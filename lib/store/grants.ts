/**
 * grants.json：项目级连接授权（ro/rw）。
 * 键是 normalizeProjectKey 归一化后的项目路径。
 */
import * as path from 'node:path';
import type { AccessMode } from '../adapters/types.js';
import { normalizeProjectKey } from './normalize.js';
import { readJson, writeJsonAtomic } from './io.js';
import { normalizeDataScope, type DataScope } from './data-scope.js';

export interface GrantEntry {
  connId: string;
  mode: AccessMode;
  grantedAt: string;
  /**
   * 该授权可用的库白名单（连接内的库级收窄）。
   * 缺省（字段不存在）= 不限制（兼容旧文件与程序化授权）；空数组 = 一个库都不允许。
   * 名称精确匹配、大小写不敏感；sqlite 单文件库不参与库级校验。
   */
  databases?: string[];
  /**
   * 数据锁（数据范围）：缺省 = 全部数据。scoped 时按库/模式/表白名单与行级规则收窄读取。
   * 与 databases 正交：databases 决定「能连哪些库」，dataScope 决定「每张表能读多少行」。
   */
  dataScope?: DataScope;
}

/** 授权解析结果：模式 + 可选库白名单 */
export interface GrantResolution {
  mode: 'ro' | 'rw';
  databases?: string[];
  dataScope?: DataScope;
}

/**
 * 库白名单归一：去首尾空白、丢弃空项、大小写不敏感去重。
 * 非数组（字段缺省）返回 undefined = 不限制；空数组原样返回 = 一个库都不允许。
 */
export function normalizeDatabases(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    if (name === '') continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** 两条授权的库白名单合并：显式值优先（含空数组 = 禁止全部），都缺省才保持不限制 */
function mergeDatabases(a: string[] | undefined, b: string[] | undefined): string[] | undefined {
  const first = normalizeDatabases(a);
  if (first !== undefined) return first;
  return normalizeDatabases(b);
}

/** 迁移合并：同键两条授权列表按连接去重，rw 胜出（rw > ro，对齐 check），grantedAt 取较新 */
function mergeGrantLists(a: GrantEntry[], b: GrantEntry[]): GrantEntry[] {
  const map = new Map<string, GrantEntry>();
  for (const g of [...a, ...b]) {
    const prev = map.get(g.connId);
    if (!prev) {
      const entry: GrantEntry = { ...g };
      const databases = normalizeDatabases(entry.databases);
      if (databases) entry.databases = databases;
      else delete entry.databases;
      map.set(g.connId, entry);
      continue;
    }
    const mode: AccessMode = prev.mode === 'rw' || g.mode === 'rw' ? 'rw' : g.mode;
    const merged: GrantEntry = { connId: g.connId, mode, grantedAt: prev.grantedAt > g.grantedAt ? prev.grantedAt : g.grantedAt };
    const databases = mergeDatabases(prev.databases, g.databases);
    if (databases) merged.databases = databases;
    // 数据锁：scoped 一方胜出（合并场景是路径归一化撞键，scoped 配置更具体）
    const scope = prev.dataScope?.level === 'scoped' ? prev.dataScope : g.dataScope;
    if (scope !== undefined) merged.dataScope = scope;
    map.set(g.connId, merged);
  }
  return [...map.values()];
}

interface GrantsFile {
  grants: Record<string, GrantEntry[]>;
}

/** 绝对路径形态的键（盘符开头或 POSIX 根开头）：仅这类键参与迁移归一 */
const PATH_KEY = /^(?:[a-z]:[\\/]|\/)/i;

export class GrantStore {
  private readonly file: string;

  constructor(dir: string) {
    this.file = path.join(dir, 'grants.json');
  }

  /**
   * 读入 + 兼容迁移：修复前的 grants.json 键未做 Windows 全路径小写归一
   * （仅盘符小写），同一目录可能存在多个大小写变体键。读入时把「绝对路径
   * 形态」的键统一归一化，变体合并为同一键（同连接多模式时 rw 胜出、
   * grantedAt 取最新，与 check 语义一致），下次 save 自然落盘为新键。
   * 非路径形态的键（历史遗留/测试桩，非 normalizeProjectKey 产出物）
   * 原样保留——resolve 会把它们误改写为绝对路径。归一化幂等，对新格式文件零开销。
   */
  private load(): GrantsFile {
    const raw = readJson<GrantsFile>(this.file, { grants: {} });
    const grants: GrantsFile['grants'] = {};
    for (const [k, list] of Object.entries(raw.grants ?? {})) {
      const key = PATH_KEY.test(k) ? normalizeProjectKey(k) : k;
      const prev = grants[key];
      grants[key] = prev ? mergeGrantLists(prev, list) : list;
    }
    return { grants };
  }

  private save(data: GrantsFile): void {
    // 0600 对齐 dsh-ssh-tunnel：授权关系本身也是敏感面（泄露项目↔库映射）
    writeJsonAtomic(this.file, data, 0o600);
  }

  /** 某项目的全部授权（含库白名单与数据锁，不含 grantedAt，展示层无需时间戳） */
  grantsFor(projectKey: string): { connId: string; mode: 'ro' | 'rw'; databases?: string[]; dataScope?: DataScope }[] {
    const key = normalizeProjectKey(projectKey);
    return (this.load().grants[key] ?? []).map(({ connId, mode, databases, dataScope }) => {
      const out: { connId: string; mode: 'ro' | 'rw'; databases?: string[]; dataScope?: DataScope } = { connId, mode };
      const normalized = normalizeDatabases(databases);
      if (normalized) out.databases = normalized;
      if (dataScope !== undefined) out.dataScope = dataScope;
      return out;
    });
  }

  /**
   * 授权或改授权（同连接重复授权视为更新模式）。键在入口归一化，调用方传原始路径亦可。
   * databases 为 undefined 表示「保持既有库白名单不变」；数组表示覆盖（空数组 = 禁止全部库）。
   * 重新授权即整体替换：databases 与 dataScope 都缺省时清掉旧值；level 'all' 与缺省形态落盘为无字段。
   * schemaCapable：连接是否具备独立 schema 层（pg/gaussdb/sqlserver），透传给归一校验。
   */
  grant(projectKey: string, connId: string, mode: AccessMode, options?: { databases?: string[]; dataScope?: unknown; schemaCapable?: boolean }): void {
    const key = normalizeProjectKey(projectKey);
    const data = this.load();
    const list = data.grants[key] ?? [];
    const existing = list.find((g) => g.connId === connId);
    const databases = options?.databases;
    const dataScope = options?.dataScope;
    const normalized = databases === undefined ? undefined : normalizeDatabases(databases);
    // 重新授权即整体替换：dataScope 缺省时清掉旧的（历史语义＝无边界的授权）
    let scope: DataScope | undefined;
    if (dataScope !== undefined) {
      const parsed = normalizeDataScope(dataScope, options?.schemaCapable);
      scope = parsed.level === 'scoped' ? parsed : undefined;
    }
    // databases 是 dataScope 的镜像：新接口只发 dataScope，旧读者的库级检查继续生效；
    // 两者都缺省＝不限制库（删掉旧镜像，避免上一次的收窄残留）
    // level all 只表示不限库（不落 databases），scoped 才落清单（空清单＝一个库都不允许）
    const nextDatabases = dataScope !== undefined ? (scope === undefined ? undefined : scope.databases) : normalized;
    if (existing) {
      existing.mode = mode;
      existing.grantedAt = new Date().toISOString();
      if (nextDatabases !== undefined) existing.databases = nextDatabases;
      else delete existing.databases;
      if (scope !== undefined) existing.dataScope = scope;
      else delete existing.dataScope;
    } else {
      const entry: GrantEntry = { connId, mode, grantedAt: new Date().toISOString() };
      if (nextDatabases !== undefined) entry.databases = nextDatabases;
      if (scope !== undefined) entry.dataScope = scope;
      list.push(entry);
    }
    data.grants[key] = list;
    this.save(data);
  }

  /** 撤销某项目对某连接的授权。不存在时静默返回 */
  revoke(projectKey: string, connId: string): void {
    const key = normalizeProjectKey(projectKey);
    const data = this.load();
    const list = data.grants[key];
    if (!list) return;
    const next = list.filter((g) => g.connId !== connId);
    if (next.length === list.length) return;
    if (next.length === 0) delete data.grants[key];
    else data.grants[key] = next;
    this.save(data);
  }

  /**
   * 解析某项目对某连接的授权：模式 + 库白名单 + 数据锁；未授权返回 undefined。
   * 同连接存在多条（历史迁移残留）时 rw 覆盖 ro，库白名单取首条非空，数据锁 scoped 胜出。
   */
  resolve(projectKey: string, connId: string): GrantResolution | undefined {
    const key = normalizeProjectKey(projectKey);
    const entries = (this.load().grants[key] ?? []).filter((g) => g.connId === connId);
    if (entries.length === 0) return undefined;
    const mode: 'ro' | 'rw' = entries.some((g) => g.mode === 'rw') ? 'rw' : 'ro';
    let databases: string[] | undefined;
    let dataScope: DataScope | undefined;
    for (const e of entries) {
      if (!databases) databases = normalizeDatabases(e.databases);
      if (e.dataScope?.level === 'scoped') dataScope = e.dataScope;
      if (databases && dataScope) break;
    }
    const out: GrantResolution = { mode };
    if (databases) out.databases = databases;
    if (dataScope !== undefined) out.dataScope = dataScope;
    return out;
  }

  /** 检查授权模式；未授权返回 undefined（ro < rw，rw 覆盖 ro）。键在入口归一化 */
  check(projectKey: string, connId: string): AccessMode | undefined {
    return this.resolve(projectKey, connId)?.mode;
  }

  /** 级联清理：删除某连接在全项目范围的授权（由 ConnectionStore.remove 调用） */
  removeConn(connId: string): void {
    const data = this.load();
    let dirty = false;
    for (const key of Object.keys(data.grants)) {
      const list = data.grants[key];
      if (!list) continue;
      const next = list.filter((g) => g.connId !== connId);
      if (next.length !== list.length) {
        dirty = true;
        if (next.length === 0) delete data.grants[key];
        else data.grants[key] = next;
      }
    }
    if (dirty) this.save(data);
  }
}
