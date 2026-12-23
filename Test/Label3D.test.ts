// Label3D：默认值、文本 setter、无 DOM 降级、有 canvas 时上传纹理
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { MeshRenderer, Node, Texture2D } from 'cc';
import { Label3D } from '../assets/scripts/game/Label3D';
import { resetMock } from './helpers';

const origWarn = console.warn;
const origDoc = (globalThis as any).document;

beforeEach(() => {
  resetMock();
  delete (globalThis as any).document;
});

afterEach(() => {
  console.warn = origWarn;
  if (origDoc === undefined) delete (globalThis as any).document;
  else (globalThis as any).document = origDoc;
});

function makeLabelNode(): { node: Node; renderer: any; label: Label3D } {
  const node = new Node('num');
  const renderer: any = node.addComponent(MeshRenderer);
  const label = node.addComponent(Label3D);
  return { node, renderer, label };
}

test('默认值：string="8" / font=serif / fontSize=50 / color 白 / lineHeight=1 / strokeWidth=2 / strokeColor 黑', () => {
  const { label } = makeLabelNode();
  assert.equal(label.string, '8');
  assert.equal(label.font, 'serif');
  assert.equal(label.fontSize, 50);
  assert.equal(label.lineHeight, 1);
  assert.equal(label.strokeWidth, 2);
  assert.deepEqual([label.color.r, label.color.g, label.color.b, label.color.a], [255, 255, 255, 255]);
  assert.deepEqual([label.strokeColor.r, label.strokeColor.g, label.strokeColor.b, label.strokeColor.a], [0, 0, 0, 255]);
});

test('string setter 记录文本；无 DOM 环境安全降级不抛错、不改材质', () => {
  const { renderer, label } = makeLabelNode();
  assert.doesNotThrow(() => {
    label.string = '5';
  });
  assert.equal(label.string, '5');
  assert.doesNotThrow(() => {
    label.string = 3 as any;
  });
  assert.equal(label.string, '3');
  assert.doesNotThrow(() => {
    label.string = null as any;
  });
  assert.equal(label.string, '');
  assert.equal(renderer.getMaterialInstance(0).props.mainTexture, undefined);
});

test('有 canvas 环境：绘制文字并设置材质 mainTexture', () => {
  const calls: string[] = [];
  const ctx = {
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 0,
    strokeStyle: '',
    fillStyle: '',
    measureText(text: string) {
      return { width: 20 * Math.max(1, text.length) };
    },
    clearRect(...args: any[]) {
      calls.push('clearRect:' + args.length);
    },
    strokeText(text: string) {
      calls.push('strokeText:' + text);
    },
    fillText(text: string) {
      calls.push('fillText:' + text);
    },
  };
  const canvas: any = { width: 0, height: 0, getContext: () => ctx };
  (globalThis as any).document = { createElement: () => canvas };

  const node = new Node('num');
  const renderer: any = node.addComponent(MeshRenderer);
  const label = node.addComponent(Label3D);
  calls.length = 0;
  label.string = '12';

  const mat = renderer.getMaterialInstance(0);
  assert.ok(mat.props.mainTexture instanceof Texture2D, '应设置 mainTexture 为 Texture2D');
  assert.equal((mat.props.mainTexture as any).image.data, canvas);
  assert.ok(canvas.width > 0 && canvas.height > 0);
  assert.ok(calls.indexOf('strokeText:12') >= 0, '应描边绘制文字');
  assert.ok(calls.indexOf('fillText:12') >= 0, '应填充绘制文字');
  assert.ok(calls.indexOf('clearRect:4') >= 0);

  // 再次改文本会重新绘制并更新纹理
  const firstTex = mat.props.mainTexture;
  label.string = '9';
  assert.notEqual(mat.props.mainTexture, firstTex);
  assert.ok(calls.filter((c) => c === 'fillText:9').length === 1);
});

test('节点没有 MeshRenderer 时安全降级', () => {
  const node = new Node('bare');
  let label: Label3D;
  assert.doesNotThrow(() => {
    label = node.addComponent(Label3D);
  });
  assert.doesNotThrow(() => {
    label!.string = '7';
  });
  assert.equal(label!.string, '7');
});
