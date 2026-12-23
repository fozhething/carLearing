---
name: cocos-replica-pitfalls
description: Guardrails for Cocos Creator 3.8 game replication covering layering, prefab meta uuids, headless cc mocks, and runtime pitfalls. Use when building, testing, or debugging this project.
---

# Cocos Replica Pitfalls

Apply these rules when implementing, fixing, or reviewing this Cocos Creator 3.8 replica project. They capture hard-won constraints from eight construction stages.

## First checks

1. Read `docs/项目完整骨架.md` for module ownership and public contracts.
2. Read `docs/问题与踩坑总结.md` before debugging runtime or test issues.
3. Inspect the real prefab node paths before writing UI binding code. Never edit prefabs unless the user explicitly asks.

## Architecture rules

- Keep rules in `GameModel` as pure TypeScript (no `cc` imports). Depend only on `ConfigLoader`, `EventManager`, and `UserData`.
- Keep asset loading in `ConfigLoader` / `AssetsManager`; views and popups must not call `assetManager` directly.
- Keep node manipulation in `BoardView`, `Part1Item`, `Part2Item`, `Part3Item`, layers, and popups. `GameLayer` coordinates flow and presentation only.
- Keep platform capabilities in `PlatformManager` (ads, share, sidebar, vibration) and analytics in `AnalyticsMock`.
- Preserve public contracts: `GameLayer.current` methods (`setPaused`, `getStarTimes`, `getCurrentLevel`, `reviveFromFail`, `clearBasketToBoard`, `restartLevel`, `debugInstantWin`, `enterLevel`), popup parameter shapes, save fields, and event names.
- Route settlement through one entry: `forceWin()` marks orders complete and sets status win WITHOUT setting `isSettled`; `settleWin()` owns `isSettled`, rewards, and `LEVEL_WIN`. Do not set settlement flags in multiple places.

## Prefab and meta discipline

- For scripts bound to existing prefabs, copy the matching `.ts.meta` from the reference project so the uuid matches the prefab compressed script type. Verify by grepping the prefab for the compressed uuid.
- Keep existing meta UUIDs stable when rewriting a script (`Part3Item`, `GameLayer`, `BoardView`, etc.).
- Do not add or rename prefab nodes in code assumptions; read exact paths with `getChildByPath`.
- Bind both `Button.EventType.CLICK` and `Node.EventType.TOUCH_END` according to whether the target node has a `Button` component.
- When rewriting logic that a prefab still binds to, preserve node names and event contracts.

## Runtime safety rules

- Guard every cached component reference before touching `.node`: destroyed Cocos nodes leave `component.node === null`. In `BoardView`, filter `_items` with `item && !item.collected && item.node && item.node.isValid`. In `Part3Item`, guard `!this.node` in `hitTest` and `getWorldRect`.
- Clear conflicting popups before opening settlement modals: close `FillBasketTipPopup` before `FailPopup`, `WinPopup`, or level entry.
- Keep async tokens (`_buildToken`, `_enterToken`) and check them together with `this.isValid` after every `await`. Discard stale results and destroy nodes created by stale work.
- In animation completion callbacks, verify model state still matches the request (`this._model.activeOrders[slotIndex] === nextOrder`) before writing UI state.
- In `BoardView`, lock drag/zoom/wheel/tap through `setInteractionGuard`; reset touch state on `TOUCH_CANCEL` without triggering a tap.
- Normalize `Math.max/Math.min` clamp results with `|| 0` to avoid `-0` in strict comparisons.
- Clean up listeners and static references on removal: `EventManager.targetOff`, `GameLayer.current = null`, increment `_enterToken`, and `node.off` in `onDestroy`.

## Headless test rules

- Run tests from project root with `npm test`; test files live in root `Test/`, never under `assets/` (Cocos compiles all assets TS).
- `Test/register.mjs` redirects `cc` to `Test/mocks/cc.mjs` and transpiles TS; do not import Node modules from game scripts.
- Mock `Node.addComponent` calls `onLoad` once (with idempotent guards in components). Keep it consistent with engine lifecycle.
- In `Test/mocks/cc.mjs`, keep `Vec2/Vec3.clone`, `Rect`, `EventTouch` (multi-touch + delta), `EventMouse`, `PolygonCollider2D`, `UITransform.convertToNodeSpaceAR/getBoundingBoxToWorld`, and `tween.to/onUpdate` functional. Do not reduce them to no-ops.
- Default item prefab root `UITransform` must have a real size (fallback to child size), otherwise `Part3Item.hitTest` never hits.
- For UI flow tests, drive real event paths: emit `TOUCH_START` then `TOUCH_END` on the board node using `makeTouchEvent` at the item's world position. Do not emit item `TOUCH_END` directly (items no longer bind per-node events).
- Give test items spread positions when overlap is not under test; otherwise occlusion marks lower items blocked and clicks fail unexpectedly. For occlusion tests use explicit coordinates and `keepPositions`.
- Wait for asynchronous work with `waitFor` (`itemData`, `opened`, sound `oneShotCalls`, `isSettled`) instead of asserting immediately after async UI refreshes.
- Restore globals after each test: `delete globalThis.wx`, `delete globalThis.location`, restore `console.log`, `Date.now`, and `Math.random`.
- Preload fixtures per test with `installDefaultBundleLoader({...})`; use `customLevels`, `overrides`, `omitPrefabs/omitTextures`, `omitLevelFiles`, `prefabFactory`, `spriteSizes`, `delay` to simulate errors and races.

## Symptom to check quickly

| Symptom | Likely cause |
|---|---|
| Missing Script on a prefab | Script meta uuid differs from reference prefab binding |
| Click on item does nothing in tests | `BoardView.onLoad` not triggered, item positions overlap/blocked, or click emitted on item node instead of board |
| `Cannot read properties of null (reading 'isValid')` | Iterating destroyed `Part3Item` caches; guard `item.node` |
| Two popups overlap on failure | Close `FillBasketTipPopup` before opening `FailPopup`/`WinPopup` |
| Order card shows previous order after chain completion | Stale `setOrder` after nested `ORDER_COMPLETED`; guard active order identity |
| Stale basket UI after revive/clear | Async `refreshBasket` race; wait or version the refresh |
| Test sees `[object Object]` in logs | Serialize captured object args with `JSON.stringify` |
| Test fails only with `-0` vs `0` | Normalize clamp results with `|| 0` |

## Before reporting done

1. Run `npm test` and keep all tests passing; add a regression test for every runtime bug fixed.
2. Run TypeScript check and filter pre-existing test-config noise; ensure no new errors in `assets/`.
3. Verify prefab/meta UUID correspondence for any newly bound script.
4. State clearly which editor/preview/manual checks were not run.
