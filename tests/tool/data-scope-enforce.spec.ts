/**
 * 数据锁服务端强制（阶段 2）：语句级闸门、元数据过滤、对象定位、传输源拒绝。
 * 全部离线：fixture 注入内存假适配器，不装驱动。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONN_ID, makeFixture } from './fixture.js';
import type { Fixture } from './fixture.js';
import { normalizeProjectKey } from '../../lib/store/index.js';
import type { QueryResult } from '../../lib/adapters/types.js';

// 库必须显式 partial 才会逐表收窄；full 库表示该库内全部数据
const SCOPED = {
  level: 'scoped' as const,
  databases: ['app'],
  databaseModes: { app: 'partial' as const },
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

  it('白名单外的库 → DATABASE_NOT_GRANTED', async () => {
    const fx = await makeFixture('rw');
    try {
      lockProject(fx);
      await expect(fx.service.query(fx.projectA, CONN_ID, 'select * from users', [], undefined, 'other')).rejects.toMatchObject({
        code: 'DATABASE_NOT_GRANTED',
        message: expect.stringContaining('Data scope: database "other" is outside the range allowed for the current project (data scope: 1 database, 1 table)'),
      });
    } finally {
      await fx.dispose();
    }
  });

  it('pg：显式 database 是目标库名（full 库放行）；未传时按默认库 fail-closed 并提示可用库', async () => {
    const fx = await makeFixture('rw', { kind: 'postgresql' });
    try {
      fx.store.connections.create({
        id: 'c2',
        kind: 'postgresql',
        name: 'pg-default',
        fields: { host: '127.0.0.1', port: 5432, user: 'u', password: 'p', database: 'postgres' },
      });
      fx.store.grants.grant(normalizeProjectKey(fx.projectA), 'c2', 'rw', {
        dataScope: { level: 'scoped', databases: ['mir_103196'], databaseModes: { mir_103196: 'full' } },
      });

      const ok = await fx.service.query(fx.projectA, 'c2', 'SELECT 1', undefined, undefined, 'mir_103196');
      expect(isResult(ok)).toBe(true);

      await expect(fx.service.query(fx.projectA, 'c2', 'SELECT 1')).rejects.toMatchObject({
        code: 'DATABASE_NOT_GRANTED',
        message: expect.stringContaining('allowed databases: mir_103196'),
      });
    } finally {
      await fx.dispose();
    }
  });

  it('sqlserver：full 库的 CREATE SCHEMA 不被数据锁当成库名，进入确认流程', async () => {
    const fx = await makeFixture('rw', { kind: 'sqlserver' });
    try {
      fx.store.connections.create({
        id: 'ss1',
        kind: 'sqlserver',
        name: 'ss-default',
        fields: { host: '127.0.0.1', port: 1433, user: 'u', password: 'p', database: 'odysseum_106437' },
      });
      fx.store.grants.grant(normalizeProjectKey(fx.projectA), 'ss1', 'rw', {
        dataScope: { level: 'scoped', databases: ['odysseum_106437'], databaseModes: { odysseum_106437: 'full' } },
      });
      const r = await fx.service.execute(fx.projectA, 'ss1', 'CREATE SCHEMA mon AUTHORIZATION dbo');
      expect(r).toMatchObject({ needConfirmation: true });
    } finally {
      await fx.dispose();
    }
  });

  it('pg partial：execute/execute_file 放行函数/过程 DDL 体内的 CALL/EXECUTE，并要求确认', async () => {
    const statements: string[] = [];
    const fx = await makeFixture('rw', {
      kind: 'postgresql',
      execute: async (statement) => {
        statements.push(statement);
        return { affectedRows: 0, message: 'ok', commandTag: 'CREATE FUNCTION' };
      },
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbt-scope-pg-'));
    try {
      fx.store.connections.create({
        id: 'pg1',
        kind: 'postgresql',
        name: 'pg-default',
        fields: { host: '127.0.0.1', port: 5432, user: 'u', password: 'p', database: 'app' },
      });
      fx.store.grants.grant(normalizeProjectKey(dir), 'pg1', 'rw', {
        dataScope: {
          level: 'scoped',
          databases: ['app'],
          databaseModes: { app: 'partial' },
          tables: { app: [{ name: 'users', mode: 'full' }] },
        },
      });
      const fn = `create or replace function f() returns void
as $function$
begin
  call pdt_settv('a', 1);
  execute 'update hidden_table set x = 1';
end;
$function$ language plpgsql;`;
      fs.writeFileSync(path.join(dir, 'fn.sql'), fn, 'utf8');

      const fileFirst = await fx.service.executeFile(dir, 'pg1', { path: 'fn.sql' });
      expect(fileFirst).toMatchObject({ needConfirmation: true });
      expect(statements).toHaveLength(0);
      await fx.service.executeFile(dir, 'pg1', {
        path: 'fn.sql',
        challengeId: (fileFirst as unknown as { challengeId: string }).challengeId,
      });

      const execFirst = await fx.service.execute(dir, 'pg1', fn);
      expect(execFirst).toMatchObject({ needConfirmation: true });
      await fx.service.execute(dir, 'pg1', fn, undefined, (execFirst as unknown as { challengeId: string }).challengeId);
      expect(statements).toEqual([fn, fn]);

      // 注释/字符串中的 call 放行；顶层 CALL 仍被 partial 策略拦截
      await expect(fx.service.execute(dir, 'pg1', "select 'call pdt_settv()'::text")).resolves.toBeDefined();
      await expect(fx.service.execute(dir, 'pg1', 'CALL pdt_settv()')).rejects.toMatchObject({
        code: 'DATA_DENIED',
        message: expect.stringContaining('stored procedure calls are unavailable in partial mode'),
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      await fx.dispose();
    }
  });

  it('ro-грант остаётся READ_ONLY для DDL функции в partial-режиме', async () => {
    const fx = await makeFixture('ro', { kind: 'postgresql' });
    try {
      fx.store.connections.create({
        id: 'pg1',
        kind: 'postgresql',
        name: 'pg-default',
        fields: { host: '127.0.0.1', port: 5432, user: 'u', password: 'p', database: 'app' },
      });
      fx.store.grants.grant(normalizeProjectKey(fx.projectA), 'pg1', 'ro', {
        dataScope: {
          level: 'scoped',
          databases: ['app'],
          databaseModes: { app: 'partial' },
          tables: { app: [{ name: 'users', mode: 'full' }] },
        },
      });
      await expect(
        fx.service.execute(
          fx.projectA,
          'pg1',
          "create or replace function f() returns void as $function$ begin call pdt_settv(); end; $function$ language plpgsql;",
        ),
      ).rejects.toMatchObject({ code: 'READ_ONLY' });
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
        databaseModes: { app: 'partial' },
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

describe('data scope: browse enforcement', () => {
  const FULL_AND_PARTIAL = {
    level: 'scoped' as const,
    databases: ['app'],
    databaseModes: { app: 'partial' as const },
    tables: {
      app: [
        { name: 'users', mode: 'full' as const },
        { name: 'events' },
        { name: 'orders' },
        { name: 'samples' },
      ],
    },
    dateRules: [{ database: 'app', table: 'orders', column: 'created_at', days: 7 }],
    sampleRules: [{ database: 'app', table: 'samples' }],
  };

  it('full 表：翻页与总数放开', async () => {
    let counts = 0;
    const fx = await makeFixture('rw', {
      kind: 'mysql',
      previewRows: async () => ({ columns: ['id'], rows: [[1]], rowCount: 1 }),
      countRows: async () => {
        counts += 1;
        return 42;
      },
    });
    try {
      lockProject(fx, FULL_AND_PARTIAL);
      const r = await fx.service.preview(fx.projectA, CONN_ID, 'users', 10, 'app', 10, true);
      expect(r.total).toBe(42);
      expect(counts).toBe(1);
    } finally {
      await fx.dispose();
    }
  });

  it('partial 表：offset>0 → DATA_DENIED；总数缺失（countRows 不调用）', async () => {
    let counts = 0;
    const fx = await makeFixture('rw', {
      kind: 'mysql',
      countRows: async () => {
        counts += 1;
        return 42;
      },
    });
    try {
      lockProject(fx, FULL_AND_PARTIAL);
      const first = await fx.service.preview(fx.projectA, CONN_ID, 'events', 10, 'app', 0, true);
      expect(first.total).toBeUndefined();
      expect(counts).toBe(0);
      await expect(fx.service.preview(fx.projectA, CONN_ID, 'events', 10, 'app', 10, true)).rejects.toMatchObject({
        code: 'DATA_DENIED',
      });
    } finally {
      await fx.dispose();
    }
  });

  it('日期规则表：预览走字段筛选（窗口条件），审计带 [LOCK:date]', async () => {
    let seen: unknown;
    const fx = await makeFixture('rw', {
      kind: 'mysql',
      filterRows: async (_t, filters) => {
        seen = filters;
        return { columns: ['id'], rows: [[7]], rowCount: 1 };
      },
    });
    try {
      lockProject(fx, FULL_AND_PARTIAL);
      const r = await fx.service.preview(fx.projectA, CONN_ID, 'orders', 10, 'app');
      expect(r.rows[0]).toEqual([7]);
      const list = seen as Array<{ column: string; op: string }>;
      expect(list.map((f) => f.column)).toEqual(['created_at', 'created_at']);
      expect(fx.store.audit.tail(5).some((e) => /\[LOCK:date\]/.test(e.statement))).toBe(true);
    } finally {
      await fx.dispose();
    }
  });

  it('抽样规则表：按天冻结（两次预览只抽样一次）', async () => {
    let samples = 0;
    const fx = await makeFixture('rw', {
      kind: 'mysql',
      sampleRows: async (_t, limit) => {
        samples += 1;
        return { columns: ['id'], rows: [[limit]], rowCount: 1 };
      },
    });
    try {
      lockProject(fx, FULL_AND_PARTIAL);
      const a = await fx.service.preview(fx.projectA, CONN_ID, 'samples', 10, 'app');
      const b = await fx.service.preview(fx.projectA, CONN_ID, 'samples', 10, 'app');
      expect(samples).toBe(1);
      expect(a.rows).toEqual(b.rows);
      expect(a.rows[0]).toEqual([50]);
    } finally {
      await fx.dispose();
    }
  });

  it('规则表的内容搜索 → DATA_DENIED；锁外表预览 → DATA_DENIED', async () => {
    const fx = await makeFixture('rw', {
      kind: 'mysql',
      searchRows: async () => ({ columns: ['id'], rows: [[1]], rowCount: 1 }),
    });
    try {
      lockProject(fx, FULL_AND_PARTIAL);
      await expect(fx.service.previewSearch(fx.projectA, CONN_ID, 'orders', 'x')).rejects.toMatchObject({
        code: 'DATA_DENIED',
      });
      await expect(fx.service.preview(fx.projectA, CONN_ID, 'secrets')).rejects.toMatchObject({ code: 'DATA_DENIED' });
    } finally {
      await fx.dispose();
    }
  });
});
