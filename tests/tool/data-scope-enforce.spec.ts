/**
 * 数据锁服务端强制（阶段 2）：语句级闸门、元数据过滤、对象定位、传输源拒绝。
 * 全部离线：fixture 注入内存假适配器，不装驱动。
 */
import { describe, expect, it } from 'vitest';
import { CONN_ID, makeFixture } from './fixture.js';
import type { Fixture } from './fixture.js';
import { normalizeProjectKey } from '../../lib/store/index.js';
import type { QueryResult } from '../../lib/adapters/types.js';

const SCOPED = {
  level: 'scoped' as const,
  databases: ['app'],
  tables: { app: [{ name: 'users', mode: 'full' as const }] },
};

/** 把 fixture 的项目改成数据锁配置（mysql: 库 = app，默认库来自 URL） */
function lockProject(fx: Fixture, scope: unknown = SCOPED): void {
  fx.store.grants.grant(normalizeProjectKey(fx.projectA), CONN_ID, 'rw', { dataScope: scope });
}

function isResult(v: unknown): v is QueryResult {
  return Boolean(v && typeof v === 'object' && Array.isArray((v as QueryResult).rows));
}

describe('data scope: statement gate', () => {
  it('锁外表的自由读取 → DATA_DENIED，审计记 ok:false', async () => {
    const fx = await makeFixture('rw');
    try {
      lockProject(fx);
      await expect(fx.service.query(fx.projectA, CONN_ID, 'select * from orders')).rejects.toMatchObject({
        code: 'DATA_DENIED',
      });
      const audit = fx.store.audit.tail(20);
      expect(audit.some((e) => e.action === 'query' && e.ok === false && /outside the range/.test(e.error ?? ''))).toBe(true);
    } finally {
      await fx.dispose();
    }
  });

  it('锁内表放行；锁内写语句（danger）仍走确认流程', async () => {
    const fx = await makeFixture('rw');
    try {
      lockProject(fx);
      const r = await fx.service.query(fx.projectA, CONN_ID, 'select id from users');
      expect(isResult(r)).toBe(true);
      const confirm = await fx.service.execute(fx.projectA, CONN_ID, 'drop table users');
      expect(confirm).toMatchObject({ needConfirmation: true });
    } finally {
      await fx.dispose();
    }
  });

  it('未配置数据锁 → 任意语句放行', async () => {
    const fx = await makeFixture('rw');
    try {
      const r = await fx.service.query(fx.projectA, CONN_ID, 'select * from orders');
      expect(isResult(r) && r.rowCount).toBe(1);
    } finally {
      await fx.dispose();
    }
  });

  it('level=all → 不拦任何语句', async () => {
    const fx = await makeFixture('rw');
    try {
      lockProject(fx, { level: 'all' });
      const r = await fx.service.query(fx.projectA, CONN_ID, 'select * from orders');
      expect(isResult(r) && r.rowCount).toBe(1);
    } finally {
      await fx.dispose();
    }
  });

  it('白名单外的库 → DATA_DENIED', async () => {
    const fx = await makeFixture('rw');
    try {
      lockProject(fx);
      await expect(fx.service.query(fx.projectA, CONN_ID, 'select * from users', [], undefined, 'other')).rejects.toMatchObject({
        code: 'DATA_DENIED',
      });
    } finally {
      await fx.dispose();
    }
  });
});

describe('data scope: metadata filtering', () => {
  it('tables() 只回锁内表；日期规则表标 date，无规则范围内表标 cap', async () => {
    const fx = await makeFixture('rw', {
      kind: 'mysql',
      listTables: async () => [
        { name: 'users', type: 'TABLE' },
        { name: 'orders', type: 'TABLE' },
        { name: 'events', type: 'TABLE' },
      ],
    });
    try {
      lockProject(fx, {
        level: 'scoped',
        databases: ['app'],
        tables: {
          app: [
            { name: 'users', mode: 'full' },
            { name: 'events' },
            { name: 'orders' },
          ],
        },
        dateRules: [{ database: 'app', table: 'orders', column: 'created_at', days: 7 }],
      });
      const listed = await fx.service.tables(fx.projectA, CONN_ID);
      const byName = new Map(listed.map((t) => [t.name, t]));
      expect([...byName.keys()].sort()).toEqual(['events', 'orders', 'users']);
      expect(byName.get('users')?.locked).toBeUndefined();
      expect(byName.get('orders')?.locked).toBe('date');
      expect(byName.get('events')?.locked).toBe('cap');
    } finally {
      await fx.dispose();
    }
  });

  it('tables() 隐藏锁外表', async () => {
    const fx = await makeFixture('rw', {
      kind: 'mysql',
      listTables: async () => [
        { name: 'users', type: 'TABLE' },
        { name: 'secrets', type: 'TABLE' },
      ],
    });
    try {
      lockProject(fx);
      const listed = await fx.service.tables(fx.projectA, CONN_ID);
      expect(listed.map((t) => t.name)).toEqual(['users']);
    } finally {
      await fx.dispose();
    }
  });

  it('schema() 对锁外表 → DATA_DENIED，锁内表放行', async () => {
    const fx = await makeFixture('rw');
    try {
      lockProject(fx);
      await expect(fx.service.schema(fx.projectA, CONN_ID, 'orders')).rejects.toMatchObject({ code: 'DATA_DENIED' });
      const cols = await fx.service.schema(fx.projectA, CONN_ID, 'users');
      expect(cols[0]?.name).toBe('id');
    } finally {
      await fx.dispose();
    }
  });

  it('databases() 受数据锁库白名单约束', async () => {
    const fx = await makeFixture('rw');
    try {
      lockProject(fx);
      expect(await fx.service.databases(fx.projectA, CONN_ID)).toEqual(['app']);
    } finally {
      await fx.dispose();
    }
  });
});

describe('data scope: transfer', () => {
  it('锁内连接作为传输源 → DATA_DENIED', async () => {
    const fx = await makeFixture('rw');
    try {
      lockProject(fx);
      await expect(
        fx.service.transferStart(fx.projectA, { sourceConnId: CONN_ID, targetConnId: CONN_ID, tables: ['users'] }),
      ).rejects.toMatchObject({ code: 'DATA_DENIED' });
    } finally {
      await fx.dispose();
    }
  });
});
