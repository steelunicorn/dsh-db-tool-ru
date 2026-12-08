/**
 * Сторож вёрстки: контейнерные запросы не должны сжимать общие элементы панели.
 *
 * Причина, ради которой появился этот тест: `container-type: inline-size` включает
 * inline-size containment — внутренняя ширина перестаёт влиять на размеры элемента.
 * У флекс-элемента с `flex: none` и `width: auto` (а это все `.dbt-seg` в панели)
 * такой элемент схлопывается в ноль, содержимое вылезает наружу, и соседние кнопки
 * рисуются друг поверх друга. Симптом видно только глазами: «SQL | Скрипт» наезжал
 * на «Форматировать». Ни один тест разметки этого не поймал.
 *
 * Поэтому containment разрешён только там, где он реально нужен и где элемент
 * занимает всю ширину своего контейнера (карточка авторизации). Любой новый
 * `container-type` или `@container` в чужом месте валит этот файл — это и есть
 * сигнал «посмотри вёрстку глазами или расширь список осознанно».
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', '..', 'client', 'client.js'), 'utf8');

/** Селекторы, которым разрешено быть контейнерами, и почему это безопасно. */
const CONTAINERS: Record<string, string> = {
	// сегмент режима доступа: единственный потребитель контейнерного запроса;
	// в карточке он занимает `width: 100%`, поэтому containment не схлопывает ширину
	'.dbt-seg-modes': 'dbt-seg-modes',
};

/** Где живёт каждый `@container`-запрос и какой контейнер он имеет в виду. */
const QUERIES: Record<string, string> = {
	'.dbt-modecell .dbt-modelabel': '.dbt-seg-modes',
};

function styleRules(): string[] {
	const marker = 'styleEl.textContent = [';
	const open = src.indexOf(marker);
	const close = src.indexOf('].join(', open);
	if (open < 0 || close < 0) throw new Error('таблица стилей не найдена в client/client.js');
	const arrayText = src.slice(open + marker.length - 1, close + 1);
	return new Function('return ' + arrayText + ';')() as string[];
}

function selectorOf(rule: string): string {
	const brace = rule.indexOf('{');
	return brace < 0 ? rule.trim() : rule.slice(0, brace).trim();
}

function containerTypeSelectors(rules: string[]): string[] {
	return rules
		.filter((r) => !r.startsWith('@') && r.includes('container-type'))
		.map(selectorOf);
}

function containerQueries(rules: string[]): { query: string; inner: string }[] {
	const out: { query: string; inner: string }[] = [];
	for (const rule of rules) {
		if (!rule.startsWith('@container')) continue;
		const body = rule.slice(rule.indexOf('{') + 1, rule.lastIndexOf('}'));
		for (const part of body.split('}').map((s) => s.trim()).filter(Boolean)) {
			out.push({ query: rule.slice(0, rule.indexOf('{')).trim(), inner: selectorOf(part) });
		}
	}
	return out;
}

describe('сторож вёрстки: контейнерные запросы', () => {
	const rules = styleRules();

	it('container-type объявлен только на разрешённых селекторах', () => {
		const found = containerTypeSelectors(rules);
		expect(found.length, 'в таблице стилей пропали все container-type — проверь, не сломал ли ты прятанье подписей').toBeGreaterThan(0);
		for (const sel of found) {
			const why = CONTAINERS[sel];
			expect(
				why,
				`container-type на «${sel}» не разрешён: containment схлопывает ширину у флекс-элементов ` +
					`с width:auto (это все общие .dbt-seg/.dbt-row) и элементы слипаются. ` +
					`Добавляй containment только на класс, который занимает всю ширину карточки, и внеси его в CONTAINERS.`,
			).toBeTruthy();
		}
	});

	it('среди контейнеров нет общих классов панели', () => {
		for (const generic of ['.dbt-seg', '.dbt-row', '.dbt-col', '.dbt-card', '.dbt-panel', '.dbt-group']) {
			expect(rules.some((r) => selectorOf(r) === generic && r.includes('container-type'))).toBe(false);
		}
	});

	it('каждый @container привязан к известному контейнеру', () => {
		const queries = containerQueries(rules);
		expect(queries.length).toBeGreaterThan(0);
		for (const { query, inner } of queries) {
			const owner = QUERIES[inner];
			expect(owner, `запрос ${query} целится в «${inner}», которого нет в QUERIES — опиши, какой контейнер он имеет в виду`).toBeTruthy();
			expect(inner.startsWith('.') || inner.startsWith('[')).toBe(true);
			// контейнер должен быть объявлен и не быть общим классом
			expect(containerTypeSelectors(rules)).toContain(owner);
		}
	});

	it('в разметке у контейнера есть свой класс, а не общий .dbt-seg', () => {
		for (const [selector] of Object.entries(CONTAINERS)) {
			const cls = selector.replace('.', '');
			expect(src).toContain(cls);
			expect(src).toMatch(new RegExp(`className: "dbt-seg ${cls}"`));
		}
	});
});
