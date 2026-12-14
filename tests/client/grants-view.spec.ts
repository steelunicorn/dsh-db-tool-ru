/**
 * 「项目授权」页布局与库白名单控件回归测试（源码结构断言）。
 *
 * 布局来自上游 #54：授权列表改为卡片网格（按数据库类型分组），整卡描边与
 * 模式徽标同色（未授权灰 / 只读绿 / 读写红）。本分叉在卡片内追加库白名单
 * 选择器。契约：
 *  1) `grantCard` 渲染 `.dbt-conncard`，`borderColor` 取 `MODE_TONES[m]`；
 *  2) 卡头依次是 kind 胶囊、名称（可收缩）、模式徽标；名称列 flex + minWidth: 0；
 *  3) ro/rw 分段是卡片内独立一块（不是卡头的兄弟行），排在卡头之后；
 *  4) 范围编辑器（`GrantScopeEditor`，含库清单）在分段之后，且仅在已授权时渲染；
 *  5) 网格用 `groupByKind` + `.dbt-conncards`，卡片按 `list.map(grantCard)` 展开。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const clientFile = join(here, '..', '..', 'client', 'client.js');
const src = readFileSync(clientFile, 'utf8');
const lines = src.split('\n');

function tabsOf(line: string): number {
	let n = 0;
	while (line[n] === '\t') n++;
	return n;
}

/** 从某个 `function Xxx(props) {` 起到同缩进的收尾 `}` 为止。 */
function functionBody(name: string): string[] {
	const start = lines.findIndex((l) => l.includes('function ' + name + '(props) {'));
	expect(start).toBeGreaterThan(-1);
	const indent = tabsOf(lines[start]!);
	let end = lines.length;
	for (let i = start + 1; i < lines.length; i++) {
		if (lines[i] === '\t'.repeat(indent) + '}') {
			end = i + 1;
			break;
		}
	}
	return lines.slice(start, end);
}

describe('项目授权：卡片网格 + 三态着色', () => {
	const region = functionBody('GrantsView');
	const cardIdx = region.findIndex((l) => l.includes('function grantCard(c) {'));
	const card = cardIdx > 0 ? region.slice(cardIdx) : [];
	const cardText = card.join('\n');
	const headIdx = card.findIndex((l) => l.includes('className: "dbt-conncard-head"'));
	const segIdx = card.findIndex((l) => l.includes('className: "dbt-seg'));
	const dbIdx = card.findIndex((l) => l.includes('React.createElement(GrantScopeEditor'));

	it('卡片按模式着色，卡头含 kind 胶囊、名称与模式徽标', () => {
		expect(cardText).toContain('className: "dbt-conncard"');
		expect(cardText).toContain('style: { borderColor: MODE_TONES[m] }');
		expect(headIdx).toBeGreaterThan(-1);
		expect(card[headIdx + 1]).toContain('dbt-kindchip');
		expect(card[headIdx + 2]).toContain('dbt-conncard-name');
		expect(card[headIdx + 3]).toContain('modeBadge(m)');
	});

	it('名称列可收缩，长名不会挤掉徽标', () => {
		expect(cardText).toContain('className: "dbt-conncard-name"');
		// 名称省略由样式表负责（.dbt-conncard-name），源码里不应再写 inline flex
		const nameLine = card.find((l) => l.includes('dbt-conncard-name'))!;
		expect(nameLine).toBeDefined();
		expect(nameLine).not.toContain('whiteSpace: "nowrap"');
	});

	it('ro/rw 分段排在卡头之后，范围编辑器在分段之后', () => {
		expect(segIdx).toBeGreaterThan(headIdx);
		expect(dbIdx).toBeGreaterThan(segIdx);
	});

	it('范围编辑器仅在已授权时渲染', () => {
		expect(card[dbIdx]!.trimStart().startsWith('m ? React.createElement(GrantScopeEditor')).toBe(true);
	});

	it('网格按类型分组，卡片走 list.map(grantCard)', () => {
		expect(region.join('\n')).toContain('groupByKind(conns).map(([kind, list])');
		expect(region.join('\n')).toContain('{ className: "dbt-conncards" }, list.map(grantCard)');
	});

	it('模式段是「пиктограмма + подпись»：图标 ⊘/RO/RW，文案在 label 里', () => {
		expect(cardText).toContain('className: "dbt-modecell"');
		expect(cardText).toContain('className: "dbt-modeicon"');
		expect(cardText).toContain('className: "dbt-modelabel"');
		expect(cardText).toContain('const glyph = mode === "" ? "⊘" : mode === "ro" ? "RO" : "RW";');
		expect(cardText).toContain('const label = mode === "" ? t("modeNone") : mode === "ro" ? t("modeRo") : t("modeRw");');
		// 图标对读屏隐藏，语义留在按钮的 aria-label/title 上
		expect(cardText).toContain('"aria-hidden": "true"');
		expect(cardText).toContain('"aria-label": label,');
		expect(cardText).toContain('title: label,');
		// 长文案不再直接作为 button 文本（那是互相撞车的根因）
		expect(cardText).not.toContain('}, mode === "" ? t("modeNone")');
	});

	it('窄卡只留图标：样式表按容器宽度隐藏 label', () => {
		// containment 只挂在 сегменте режимов: на общем .dbt-seg он схлопывал ширину
		// обычных сегментов панели (SQL | Скрипт наезжал на «Форматировать»)
		expect(src).toContain('.dbt-seg-modes{container-type:inline-size;}');
		expect(src).not.toContain('.dbt-seg{container-type:inline-size;}');
		expect(cardText).toContain('className: "dbt-seg dbt-seg-modes"');
		expect(src).toContain('@container (max-width: 400px){.dbt-modecell .dbt-modelabel{display:none;}}');
		expect(src).toContain('.dbt-modelabel{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}');
	});
});

describe('库白名单已并入编辑器：旧选择器移除', () => {
	const scope = functionBody('GrantScopeEditor');
	const text = scope.join('\n');
	const view = functionBody('GrantsView');

	it('卡片不再渲染旧选择器，新编辑器承担库清单', () => {
		expect(src).not.toContain('function GrantDbPicker(');
		expect(src).not.toContain('React.createElement(GrantDbPicker');
		expect(view.join('\n')).toContain('React.createElement(GrantScopeEditor, {');
	});

	it('编辑器保留库名过滤与批量选择，且按钮在过滤框右侧', () => {
		const iInput = scope.findIndex((l) => l.includes('placeholder: t("grantDbFilter")'));
		const iAll = scope.findIndex((l) => l.includes('t("grantDbSelectAll")'));
		const iClear = scope.findIndex((l) => l.includes('t("grantDbClearAll")'));
		expect(iInput).toBeGreaterThan(-1);
		expect(iAll).toBeGreaterThan(iInput);
		expect(iClear).toBeGreaterThan(iInput);
		expect(text).toContain('"aria-label": t("grantDbFilter")');
	});

	it('过滤只收窄可见列表，候选集不变', () => {
		expect(text).toContain('const source = allDbs || dbs;');
		expect(text).toContain('const list = needle === "" ? source : source.filter((d) => d.toLowerCase().includes(needle));');
		expect(text).toContain('function selectVisible(on) {');
		expect(text).toContain('for (const d of list) toggleDb(d, on);');
		expect(text).toContain('t("grantDbFilterCount", { shown: dbs.length, total: source.length })');
	});

	it('库的行内有模式选择器，且只在勾选后显示', () => {
		const rowsAt = scope.findIndex((l) => l.includes('const dbRows = list.map((db) => {') || l.includes('const dbRows'));
		expect(rowsAt).toBeGreaterThan(-1);
		const rowsText = scope.slice(rowsAt).join('\n');
		expect(rowsText).toContain('if (on) {');
		expect(rowsText).toContain('t("scopeDbMode", { db })');
		expect(rowsText).toContain('t("scopeFull")');
		expect(rowsText).toContain('t("scopePartial")');
	});

	it('смена режима сохраняет область и legacy-список баз', () => {
		const viewText = view.join('\n');
		expect(viewText).toContain('...(existing.dataScope ? { dataScope: existing.dataScope } : {}),');
		expect(viewText).toContain('...(existing.databases !== undefined ? { databases: existing.databases } : {}),');
	});
});
