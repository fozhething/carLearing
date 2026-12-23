// LoadingLayer：绑定场景 UI/BundleLoading，控制显隐、进度与文案
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { find, Label, Node, ProgressBar } from 'cc';
import { LoadingLayer } from '../assets/scripts/layers/LoadingLayer';
import { resetMock, makeScene } from './helpers';

const origWarn = console.warn;

beforeEach(() => {
  resetMock();
});

afterEach(() => {
  console.warn = origWarn;
});

test('绑定场景节点：addComponent 后 onLoad 绑定 ProgressBar 与 Label', () => {
  makeScene();
  const loadingNode = find('UI/BundleLoading');
  const layer = loadingNode.addComponent(LoadingLayer);
  assert.equal(LoadingLayer.NODE_PATH, 'UI/BundleLoading');
  layer.setProgress(0.5, '加载中');

  const bar = find('UI/BundleLoading/ProgressBar').getComponent(ProgressBar);
  const text = find('UI/BundleLoading/Text').getComponent(Label);
  assert.equal(bar.progress, 0.5);
  assert.equal(text.string, '加载中');
});

test('setProgress 对进度做 0..1 钳制且不产生 -0 / NaN', () => {
  makeScene();
  const layer = find('UI/BundleLoading').addComponent(LoadingLayer);
  const bar = find('UI/BundleLoading/ProgressBar').getComponent(ProgressBar);

  layer.setProgress(-0.5, 'a');
  assert.equal(bar.progress, 0);
  assert.ok(Object.is(bar.progress, 0));

  layer.setProgress(2, 'b');
  assert.equal(bar.progress, 1);

  layer.setProgress(NaN, 'c');
  assert.equal(bar.progress, 0);
  assert.equal(find('UI/BundleLoading/Text').getComponent(Label).string, 'c');

  layer.setProgress(0, '');
  assert.equal(bar.progress, 0);
  assert.ok(Object.is(bar.progress, 0));
});

test('setProgress 不传文案时保留原文案', () => {
  makeScene();
  const layer = find('UI/BundleLoading').addComponent(LoadingLayer);
  layer.setProgress(0.3, '第一步');
  layer.setProgress(0.6);
  assert.equal(find('UI/BundleLoading/Text').getComponent(Label).string, '第一步');
});

test('show / hide 切换节点 active', () => {
  makeScene();
  const node = find('UI/BundleLoading');
  const layer = node.addComponent(LoadingLayer);
  assert.equal(node.active, true);
  layer.hide();
  assert.equal(node.active, false);
  layer.show();
  assert.equal(node.active, true);
});

test('挂在不含子节点的空节点上也不抛错（无进度条/文案时安全跳过）', () => {
  const bare = new Node('BareLoading');
  const layer = bare.addComponent(LoadingLayer) as LoadingLayer;
  assert.doesNotThrow(() => layer.setProgress(0.5, 'x'));
  layer.hide();
  assert.equal(bare.active, false);
  layer.show();
  assert.equal(bare.active, true);
});
