// RoleView：角色材质换色、待机/行走/坐下动画、显隐、坐姿复位
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { instantiate, Node, SkeletalAnimation, SkinnedMeshRenderer } from 'cc';
import { AssetsManager } from '../assets/scripts/core/AssetsManager';
import { RoleView } from '../assets/scripts/game/RoleView';
import {
  flushPromises,
  installDefaultBundleLoader,
  resetMock,
  waitFor,
} from './helpers';

const origWarn = console.warn;
const IDLE_ANIMS = ['Idle', 'SadIdle', 'HappyIdle', 'HappyIdle1'];
const SIT_ANIMS = ['SitLaughing', 'SitTalking'];

beforeEach(() => {
  resetMock();
  AssetsManager.resetForTest();
  RoleView.resetForTest();
  console.warn = () => {};
  installDefaultBundleLoader();
});

afterEach(() => {
  console.warn = origWarn;
});

async function makeRole(): Promise<{ node: Node; view: RoleView; anim: any; renderer: any }> {
  const prefab = await AssetsManager.loadPrefab('CarColorsCharacter', 'character_man');
  const node = instantiate(prefab) as Node;
  node.addComponent(SkeletalAnimation);
  const view = node.addComponent(RoleView);
  const anim: any = node.getComponent(SkeletalAnimation);
  const renderer: any = node.getChildByName('Character_Man')!.getComponent(SkinnedMeshRenderer);
  return { node, view, anim, renderer };
}

function materialName(renderer: any, idx = 0): string | null {
  const mat = renderer.getSharedMaterial(idx);
  return mat ? mat._name : null;
}

test('preloadMaterials 后 init：应用小写颜色材质、播放待机动画、默认隐藏', async () => {
  await RoleView.preloadMaterials();
  for (const c of ['Blue', 'Green', 'Red', 'White', 'Yellow', 'Pink', 'Purple', 'Brown']) {
    assert.ok(RoleView.getMaterial(c as any), `应缓存 ${c} 材质`);
  }
  const { node, view, anim, renderer } = await makeRole();
  view.init('Blue');
  assert.equal(node.active, false);
  assert.equal(view.color, 'Blue');
  assert.equal(materialName(renderer), 'blue');
  assert.ok(IDLE_ANIMS.indexOf(anim.current) >= 0, `应播放待机动画，实际 ${anim.current}`);
  assert.equal(view.status, 'idle');
});

test('setColor：按大写颜色名映射到小写材质并设置到 Character_Man 的 SkinnedMeshRenderer', async () => {
  await RoleView.preloadMaterials();
  const { view, renderer } = await makeRole();
  view.setColor('Red');
  assert.equal(materialName(renderer), 'red');
  view.setColor('Purple');
  assert.equal(materialName(renderer), 'purple');
  assert.equal(view.color, 'Purple');
});

test('未预加载时 setColor 异步补载材质（最终应用最新颜色）', async () => {
  const { view, renderer } = await makeRole();
  view.setColor('Green');
  await waitFor(() => materialName(renderer) === 'green', 1000);
  assert.equal(view.color, 'Green');
  assert.equal(materialName(renderer), 'green');
});

test('playWalk / playSit / playIdle：动画名正确且同状态不重复播放', async () => {
  const { view, anim } = await makeRole();
  view.init('Blue');
  anim.playCalls.length = 0;

  view.playWalk();
  assert.equal(anim.current, 'Run');
  assert.equal(view.status, 'walk');
  assert.equal(anim.playCalls.length, 1);
  view.playWalk();
  assert.equal(anim.playCalls.length, 1, '重复播放同一状态不应再次调用 play');

  view.playSit();
  assert.ok(SIT_ANIMS.indexOf(anim.current) >= 0, `坐下动画应为 ${SIT_ANIMS.join('/')}，实际 ${anim.current}`);
  assert.equal(view.status, 'sit');
  assert.equal(anim.playCalls.length, 2);
  view.playSit();
  assert.equal(anim.playCalls.length, 2);

  view.playIdle();
  assert.ok(IDLE_ANIMS.indexOf(anim.current) >= 0);
  assert.equal(view.status, 'idle');
  assert.equal(anim.playCalls.length, 3);
  view.playIdle();
  assert.equal(anim.playCalls.length, 3);
});

test('setActive 控制显隐；setSit 复位旋转', async () => {
  const { node, view } = await makeRole();
  view.init('Blue');
  assert.equal(node.active, false);
  view.setActive(true);
  assert.equal(node.active, true);
  view.setActive(false);
  assert.equal(node.active, false);

  node.setRotationFromEuler(10, 20, 30);
  view.setSit();
  const e = node.eulerAngles;
  assert.deepEqual([e.x, e.y, e.z], [0, 0, 0]);
});

test('没有动画组件时 playIdle/playWalk/playSit 不抛错', () => {
  const node = new Node('role');
  const view = node.addComponent(RoleView);
  assert.doesNotThrow(() => {
    view.playIdle();
    view.playWalk();
    view.playSit();
  });
  assert.doesNotThrow(() => view.init('Blue'));
  assert.equal(view.color, 'Blue');
  void flushPromises;
});
