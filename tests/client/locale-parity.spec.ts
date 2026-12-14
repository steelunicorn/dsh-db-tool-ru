/**
 * Паритет словарей панели: у `zh`, `en` и `ru` должен быть один и тот же набор
 * ключей. Проверка появилась после того, как новые ключи `scope*` были вставлены
 * только в китайский словарь — интерфейс показывал китайские подписи в русской
 * локали, потому что отсутствующий ключ падал в `zh`-словарь.
 *
 * Контракт:
 *  1) каждый словарь объявлен как `const <lang> = { ... };`;
 *  2) наборы ключей совпадают полностью, а не «хотя бы где-то встречаются»;
 *  3) ни один ключ не объявлен в одном словаре дважды.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', '..', 'client', 'client.js'), 'utf8');

function keysOf(lang: string): string[] {
	const start = src.indexOf('const ' + lang + ' = {');
	expect(start).toBeGreaterThan(-1);
	const end = src.indexOf('\n\t\t};', start);
	expect(end).toBeGreaterThan(start);
	const body = src.slice(start, end);
	const keys: string[] = [];
	const re = /^\t\t\t([A-Za-z_][A-Za-z0-9_]*)\s*:/gm;
	let match: RegExpExecArray | null;
	while ((match = re.exec(body))) keys.push(String(match[1]));
	return keys;
}

describe('паритет словарей панели', () => {
	const zh = keysOf('zh');
	const en = keysOf('en');
	const ru = keysOf('ru');

	it('все три словаря непустые', () => {
		expect(zh.length).toBeGreaterThan(100);
		expect(en.length).toBe(zh.length);
		expect(ru.length).toBe(zh.length);
	});

	it('наборы ключей совпадают полностью', () => {
		const sorted = (keys: string[]): string[] => [...keys].sort();
		expect(sorted(en)).toEqual(sorted(zh));
		expect(sorted(ru)).toEqual(sorted(zh));
	});

	it('новые ключи редактирования диапазона есть во всех словарях', () => {
		const scopeKeys = [
			'scopeTitle', 'scopeAll', 'scopeScoped', 'scopeSummary', 'scopeHint',
			'scopeTables', 'scopeDbMode', 'scopeSchemaMode', 'scopeTableMode', 'scopeRule',
			'scopeRuleNone', 'scopeRuleDate', 'scopeRuleSample', 'scopeColumn',
			'scopeDays', 'scopePartial', 'scopeFull', 'scopeSave', 'scopeCancel',
			'scopeLoading', 'scopeNoSchemas',
			'scopeTableFilter', 'scopeNoTablesMatch',
		];
		for (const key of scopeKeys) {
			expect(zh, 'zh:' + key).toContain(key);
			expect(en, 'en:' + key).toContain(key);
			expect(ru, 'ru:' + key).toContain(key);
		}
	});

	it('ни один ключ не повторяется внутри словаря', () => {
		for (const [lang, keys] of [['zh', zh], ['en', en], ['ru', ru]] as const) {
			const seen = new Set<string>();
			const dupes: string[] = [];
			for (const key of keys) {
				if (seen.has(key)) dupes.push(key);
				seen.add(key);
			}
			expect(dupes, lang + ' duplicates').toEqual([]);
		}
	});
});
