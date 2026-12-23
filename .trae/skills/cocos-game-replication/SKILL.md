---
name: cocos-game-replication
description: A reusable playbook for replicating a game into a clean, testable Cocos Creator 3.x project, independent of the original resource layout and art style. Use when planning, structuring, or debugging a game clone or port, or reverse-engineering a reference project.
---

# Cocos Game Replication

Reusable, engine-oriented methodology for turning a reference project or prototype into a clean, testable clone. It stays independent of the source resource layout and art. Use it when you start a new clone, restructure a port, or hit architecture/pitfall issues.

## Read this first

For the full detailed playbook, read `references/methodology.md`. This file is the quick checklist.

## The three principles

1. Code can change, contracts must not. Reverse-engineer the original's directory layout, prefab node paths, script bindings, event names, save fields, and platform capabilities before writing code.
2. Rules and presentation are separate. The core state machine must run headless in Node/plain code, not require the editor.
3. Resources are peripherals. Normalize source config into one internal DTO; the rule layer never sees the original format. When the resource layout differs, only the adapter layer changes.

## Workflow

1. Recon — inventory entry, directories, resources, config, prefabs, scripts, state machine, events, save, platform, art. Map the contract graph and find the minimum runnable loop (load config -> generate board -> click -> rule -> feedback).
2. Skeleton — put `test/` outside `assets/`. Build six infra classes by responsibility: AssetLoader, ConfigLoader, EventBus, Storage, Save/UserData, Platform (with offline Mock). Keep core/data free of engine imports.
3. Rules — pure state machine with one settlement entry; return result structs; guard paused/settled states.
4. Presentation — read real prefab paths, never guess; bind both Button CLICK and Node TOUCH_END; copy reference `.meta` for any script bound to a prefab; never edit prefabs.
5. Headless tests — make the engine and asset loading replaceable; keep mocks semantically correct, not no-ops (addComponent fires onLoad; tween applies props and callbacks; coordinate transforms accumulate parent scale; destroyed node leaves component.node null).
6. Stage delivery by dependency and risk, not by feature: skeleton+loop -> assets -> UI framework -> systems -> guide/debug -> feel. Each stage ends with green tests and explicit "not verified in editor" notes.

## Non-negotiables

- Cache-referenced components must guard `item.node && item.node.isValid` (destroyed nodes leave `node === null`).
- Close conflicting popups before opening settlement modals.
- Keep one settlement entry; force-win helpers set completion, not `settled`.
- Async work carries a token/version and re-checks validity plus current state after every `await`.
- `test/` lives outside `assets/` (Cocos compiles all assets TS).
- For scripts bound to prefabs, the `.meta` uuid must match the reference project; grep the prefab compressed uuid to verify.

## Symptom -> cause (quick lookup)

| Symptom | Likely cause |
|---|---|
| Missing Script on prefab | Script meta uuid differs from prefab binding |
| Click does nothing in tests | onLoad not fired in mock, overlapping/blocked items, or click emitted on item node instead of board |
| null reading 'isValid' crash | iterating destroyed component caches |
| Two popups overlap | conflict popup not closed before settlement modal |
| stale order/slot after chain | stale callback writes state after nested completion |
| stale UI after reset | async refresh race, no version/token |
| `[object Object]` in log assert | serialize captured object args |
| test fails only `-0` vs `0` | normalize clamp with `\|\| 0` |

## Before declaring done

1. `npm test` green; add a regression test for every runtime bug fixed.
2. Type-check with no new errors in `assets/`.
3. Verify prefab/meta uuid correspondence for newly bound scripts.
4. State clearly which editor/preview/manual checks were not run.

## Reference

- `references/methodology.md` — full recon inventory, infra responsibilities, headless mock semantics, async/race handling, delivery cadence, and a generalized pitfall checklist.
