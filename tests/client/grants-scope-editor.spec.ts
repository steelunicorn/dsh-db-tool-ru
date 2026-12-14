/**
 * «Область данных（数据锁）» в карточке доступа: разметка, монтирование и сборка payload.
 *
 * Контракт (объединённый блок выдачи и области данных):
 *  1) `GrantScopeEditor` живёт в карточке сама по себе (отдельного `GrantDbPicker` нет) и только при выданном доступе (`m ?`);
 *  2) шапка — `dbt-lockhead` с `aria-expanded`, уровень — двухкнопочный сегмент all/scoped;
 *  3) фильтр, «Выбрать все» / «Снять все» и счётчик входят в блок области данных;
 *  4) сохранение — `PUT /grants` с `dataScope: payload()`, payload отбрасывает базы вне выбора
 *     и правила без колонки (сервер всё равно нормализует, клиент не шлёт мусор);
 *  5) ключи `scope*` есть во всех трёх словарях;
 *  6) стили редактора объявлены в общем массиве.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', '..', 'client', 'client.js'), 'utf8');
const lines = src.split('\n');

function functionBody(name: string): string[] {
	const start = lines.findIndex((l) => l.includes('function ' + name + '(props) {'));
	expect(start).toBeGreaterThan(-1);
	let end = lines.length;
	for (let i = start + 1; i < lines.length; i++) if (lines[i] === '\t\t' + '}') {
		end = i + 1;
		break;
	}
	return lines.slice(start, end);
}

describe('grant scope editor', () => {
	it('legacy grant with databases but no dataScope must not throw (saved=null, initScoped=true)', () => {
		// Живой дефект: у старой выдачи есть только databases, dataScope нет → saved=null, initScoped=true;
		// инициализация читала saved.tables / saved.dateRules и роняла панель целиком.
		expect(src).toMatch(/initScoped && saved && saved\.tables/);
		expect(src).toMatch(/initScoped && saved \? \(saved\.dateRules/);
		expect(src).toMatch(/initScoped && saved \? \(saved\.sampleRules/);
		expect(src).not.toMatch(/initScoped && saved\.tables/);
	});

	const body = functionBody('GrantScopeEditor');

	it('монтируется в карточке и только при доступе; отдельного списка баз нет', () => {
		const mount = lines.findIndex((l) => l.includes('React.createElement(GrantScopeEditor, {'));
		expect(mount).toBeGreaterThan(-1);
		expect(src).not.toContain('React.createElement(GrantDbPicker, {');
		const mountBlock = lines.slice(mount, mount + 8).join("\n");
		expect(mountBlock).toContain('grant: grants.find((x) => x.connId === c.id)');
		expect(mountBlock).toContain('busy: props.busy');
	});

	it('шапка сворачиваемая, уровень — сегмент all/scoped', () => {
		const head = lines.findIndex((l) => l.includes('className: "dbt-lockhead"'));
		expect(head).toBeGreaterThan(-1);
		expect(body.join("\n")).toContain('"aria-expanded": open');
		expect(body.join('\n')).toContain('"dbt-seg dbt-seg-scope"');
		expect(body.join("\n").replace(/\s+/g, " ")).toContain('["all", t("scopeAll")], ["scoped", t("scopeScoped")]');
		expect(body.join('\n')).toContain('if (!g.mode) return null;');
	});

	it('payload: level all — без списков; scoped — базы, режимы, таблицы, правила', () => {
		const joined = body.join('\n');
		expect(joined).toContain('if (level === "all") return { level: "all" };');
		expect(joined).toContain('const scope = { level: "scoped", databases: dbs.slice() };');
		expect(joined).toContain('if (dbModes[d] === "partial") dm[d] = "partial";');
		expect(joined).toContain('if (Object.keys(sm).length) scope.schemaModes = sm;');
		expect(joined).toContain('if (hasSchemas && k !== d && schemaModes[k] === "full") continue;');
		expect(joined).toContain('if (arr.length) tt[k] = arr.map((e) => (modeOf(e) === "full" ? { name: nameOf(e), mode: "full" } : { name: nameOf(e) }));');
		expect(joined).toContain('const dr = dateRules.filter((r) => dbModes[r.database] === "partial" && dbs.includes(r.database) && r.table && r.column);');
		expect(joined).toContain('const sr = sampleRules.filter((r) => dbModes[r.database] === "partial" && dbs.includes(r.database) && r.table);');
	});

	it('фильтр и кнопки выбора работают по видимому списку', () => {
		const joined = body.join('\n');
		expect(joined).toContain('className: "dbt-scope-filter"');
		expect(joined).toContain('t("grantDbFilter")');
		expect(joined).toContain('t("grantDbSelectAll")');
		expect(joined).toContain('t("grantDbClearAll")');
		expect(joined).toContain('const list = needle === "" ? source : source.filter((d) => d.toLowerCase().includes(needle));');
		expect(joined).toContain('for (const d of list) toggleDb(d, on);');
	});

	it('дефолт для отмеченной базы — «Полностью», переключатель виден только у отмеченной', () => {
		const joined = body.join('\n');
		expect(joined).toContain('const mode = dbModes[db] === "partial" ? "partial" : "full";');
		expect(joined).toContain('if (on) {');
		expect(joined).toContain('dbt-seg dbt-seg-sm dbt-seg-dbmode');
		expect(joined).toContain('t("scopeFull")');
		expect(joined).toContain('t("scopePartial")');
		expect(joined).toContain('void ensureTables(db)');
		expect(joined).toContain('on && mode === "partial"');
	});

	it('сохранение — PUT grants с dataScope', () => {
		expect(body.join('\n')).toContain('body: { projectPath: props.projectPath, connId: g.connId, mode: g.mode, dataScope: payload() }');
	});

	it('правила: режим таблицы и правило доступны только у выбранной таблицы', () => {
		const joined = body.join('\n');
		expect(joined).toContain('if (on && tMode === "partial") {');
		expect(joined).toContain('React.createElement("option", { value: "none" }, t("scopeRuleNone"))');
		expect(joined).toContain('React.createElement("option", { value: "date" }, t("scopeRuleDate"))');
		expect(joined).toContain('React.createElement("option", { value: "sample" }, t("scopeRuleSample"))');
	});

	it('таблица: сегмент «Полностью | Частично», по умолчанию «Полностью», частично — дата / первые 50 / случайная выборка', () => {
		const joined = body.join('\n');
		expect(joined).toContain('const tMode = modeOf(e0);');
		expect(joined).toContain('if (on && idx < 0) arr.push({ name: table, mode: "full" });');
		expect(joined).toContain('if (mode === "full") setRule(db, table, "none");');
		expect(joined).toContain('"dbt-seg dbt-seg-sm dbt-seg-dbmode"');
		expect(joined).toContain('role: "group"');
		const start = joined.indexOf('function tableRow(');
		const end = joined.indexOf('if (!g.mode)', start);
		const row = joined.slice(start, end);
		expect(row).toContain('t("scopeFull")');
		expect(row).toContain('t("scopePartial")');
		expect(row).toContain('t("scopeRuleDate")');
		expect(row).toContain('t("scopeRuleNone")');
		expect(row).toContain('t("scopeRuleSample")');
		expect(row).not.toContain('React.createElement("select", {\n\t\t\t\t\t\tkey: "mode"');
		expect(row).toContain('dbt-scope-rule-sel');
		expect(src).toContain('.dbt-scope-tb .dbt-scope-rule-sel{flex:0 0 96px;width:96px;max-width:96px;min-width:0;padding:2px 4px}');
	});

	it('ключи scope* есть во всех трёх словарях', () => {
		for (const key of ['scopeTitle', 'scopeAll', 'scopeScoped', 'scopeSummary', 'scopeHint', 'scopeTables', 'scopeDbMode', 'scopeSchemaMode', 'scopeTableMode', 'scopeRule', 'scopeRuleNone', 'scopeRuleDate', 'scopeRuleSample', 'scopeColumn', 'scopeDays', 'scopePartial', 'scopeFull', 'scopeSave', 'scopeCancel', 'scopeLoading', 'scopeNoSchemas', 'scopeNoTablesMatch', 'scopeTableFilter']) {
			const hits = lines.filter((l) => l.includes(key + ':')).length;
			expect(hits, key).toBe(3);
		}
	});

	it('стили редактора объявлены', () => {
		for (const cls of ['.dbt-lock{', '.dbt-lockhead{', '.dbt-locksum{', '.dbt-scope-dbs{', '.dbt-scope-tb{', '.dbt-in-sm{', '.dbt-btn-sm{']) {
			expect(src, cls).toContain('"' + cls);
		}
	});

	it('схемное дерево: grant-schemas → grant-tables по locator "db.schema"', () => {
		const joined = body.join('\n');
		expect(joined).toContain('const hasSchemas = kind === "postgresql" || kind === "gaussdb" || kind === "sqlserver";');
		expect(joined).toContain('api("grant-schemas" + qs({ project: props.projectPath, connId: g.connId, database: db }))');
		expect(joined).toContain('api("grant-tables" + qs({ project: props.projectPath, connId: g.connId, database: locator }))');
		expect(joined).toContain('const loc = db + "." + sc;');
		expect(joined).toContain('void ensureSchemas(db)');
		expect(joined).toContain('t("scopeNoSchemas")');
		expect(joined).not.toContain('api("tables"');
		expect(joined).not.toContain('api("schemas"');
	});

	it('фильтр таблиц в частичной схеме слева от селектора режима', () => {
		const joined = body.join('\n');
		expect(joined).toContain('const [tableQ, setTableQ] = React.useState({});');
		expect(joined).toContain('t("scopeTableFilter")');
		expect(joined).toContain('t("scopeNoTablesMatch")');
		expect(joined).toContain('sTq === "" || nameOf(tb).toLowerCase().includes(sTq)');
		const rowStart = joined.indexOf('const sKids = [');
		const filterPos = joined.indexOf('dbt-scope-tfilter', rowStart);
		const modePos = joined.indexOf('if (sOn) {', rowStart);
		expect(filterPos).toBeGreaterThan(-1);
		expect(modePos).toBeGreaterThan(filterPos);
	});

	it('схемы: чекбокс и селектор «Полностью | Частично», частичный режим раскрывает таблицы', () => {
		const joined = body.join('\n');
		expect(joined).toContain('const [schemaModes, setSchemaModes] = React.useState(initScoped && saved && saved.schemaModes ? { ...saved.schemaModes } : {});');
		expect(joined).toContain('function toggleSchema(db, sc, on) {');
		expect(joined).toContain('setSchemaModes((m) => ({ ...m, [loc]: "full" }));');
		expect(joined).toContain('function patchSchemaMode(db, sc, mode) {');
		expect(joined).toContain('void ensureTables(loc);');
		expect(joined).toContain('onChange: (e) => toggleSchema(db, sc, e.target.checked)');
		expect(joined).toContain('onClick: () => patchSchemaMode(db, sc, v)');
		expect(joined).toContain('sOn && sMode === "partial"');
		expect(joined).toContain('t("scopeSchemaMode", { schema: sc })');
		expect(joined).toContain('if (on) {\n\t\t\t\t\tsetSchemaModes');
	});
});
