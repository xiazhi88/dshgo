// launch token 的来源测试。dsh 0.3 删掉了 `connection.authenticatedUrl`，
// 插件改从 `webserver/entry-url` 事件收集入场地址 —— 这里把三条路径钉死：
//   · 事件里拿得到 token 时优先用事件的
//   · 事件没有监听器（或旧版 dsh 不发这个事件）时退回 authenticatedUrl
//   · 两条都拿不到时返回空串，代理退化成纯转发而不是崩
//   · 绝不能缓存：token 每次 `dsh web` 启动都会变
//
// 跑法：node --test test/

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { makeLaunchTokenReader } from '../lib/index.js';

const noopWarn = () => {};

/**
 * 假 ctx：`entry()` 返回监听器要 push 的地址（null = 没人监听），
 * `authenticatedUrl` 模拟旧版 dsh 的取法。
 */
function fakeCtx({ entry = null, authenticatedUrl } = {}) {
  const listeners = [];
  const webServer = { port: 58859 };
  const ctx = {
    webServer,
    emit: (...args) => {
      // 兼容 emit(service, event, base, entries) 与 emit(event, base, entries) 两种形状
      const rest = args.filter((arg) => arg !== webServer);
      const [event, base, entries] = rest;
      if (event !== 'webserver/entry-url') return;
      for (const listener of listeners) listener(base, entries);
    },
    get: (key) => (key === 'webServer' ? webServer : undefined),
    on: (event, listener) => {
      if (event === 'webserver/entry-url') listeners.push(listener);
      return () => {};
    },
  };
  if (entry) {
    ctx.on('webserver/entry-url', (base, entries) => {
      const url = typeof entry === 'function' ? entry(base) : entry;
      entries.push({ label: 'dsh web', url, open: true });
    });
  }
  if (authenticatedUrl) ctx.connection = { authenticatedUrl };
  return ctx;
}

test('从 webserver/entry-url 收集到的地址里取 token', () => {
  const ctx = fakeCtx({ entry: 'http://127.0.0.1:58859/?token=tok-abc123' });
  const read = makeLaunchTokenReader(ctx, 58859, noopWarn);
  assert.equal(read(), 'tok-abc123');
});

test('事件收集到多个地址时取第一个带 token 的', () => {
  const ctx = fakeCtx();
  ctx.on('webserver/entry-url', (_base, entries) => {
    entries.push({ label: 'no-credential', url: 'http://127.0.0.1:58859/' });
    entries.push({ label: 'dsh web', url: 'http://127.0.0.1:58859/?token=tok-second', open: true });
  });
  const read = makeLaunchTokenReader(ctx, 58859, noopWarn);
  assert.equal(read(), 'tok-second');
});

test('没有 entry-url 监听器时退回 authenticatedUrl（旧版 dsh）', () => {
  const ctx = fakeCtx({
    authenticatedUrl: (base) => `${base}/?token=tok-legacy`,
  });
  const read = makeLaunchTokenReader(ctx, 58859, noopWarn);
  assert.equal(read(), 'tok-legacy');
});

test('两条路都不通时返回空串而不是抛错', () => {
  const read = makeLaunchTokenReader(fakeCtx(), 58859, noopWarn);
  assert.equal(read(), '');
});

test('不缓存：每次都重新问宿主', () => {
  let token = 'first';
  const ctx = fakeCtx({ entry: () => `http://127.0.0.1:58859/?token=${token}` });
  const read = makeLaunchTokenReader(ctx, 58859, noopWarn);
  assert.equal(read(), 'first');
  token = 'second';
  assert.equal(read(), 'second');
});

test('取 token 抛错时只警告，返回空串', () => {
  const warnings = [];
  const ctx = fakeCtx({
    authenticatedUrl: () => {
      throw new Error('boom');
    },
  });
  const read = makeLaunchTokenReader(ctx, 58859, (msg) => warnings.push(msg));
  assert.equal(read(), '');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /boom/);
});
