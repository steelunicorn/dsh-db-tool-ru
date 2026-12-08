/**
 * Контейнерный запрос у сегмента режимов не должен задевать остальные сегменты.
 *
 * `container-type: inline-size` навешивает inline-size containment: у флекс-элемента
 * с `flex: none` и `width: auto` внутренняя ширина перестаёт учитываться и схлопывается
 * в ноль. Пока правило висело на `.dbt-seg`, это ломало все обычные сегменты панели —
 * «SQL | Скрипт» и кнопка «Форматировать» рисовались друг поверх друга.
 *
 * Тест фиксирует два требования:
 *   1) containment объявлен только на `.dbt-seg-modes` (сегмент в карточке авторизации);
 *   2) сам этот класс действительно стоит на сегменте с `role: "radiogroup"`, иначе
 *      запрос `@container (max-width: 400px)` перестанет прятать подписи режимов.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', '..', 'client', 'client.js'), 'utf8');

describe('сегмент режимов: containment ограничен своим классом', () => {
	it('container-type объявлен на .dbt-seg-modes', () => {
		expect(src).toContain('.dbt-seg-modes{container-type:inline-size;}');
	});

	it('глобального .dbt-seg{container-type:...} нет', () => {
		expect(src).not.toContain('.dbt-seg{container-type:inline-size;}');
	});

	it('сегмент с role=radiogroup помечен dbt-seg-modes', () => {
		expect(src).toContain('{ className: "dbt-seg dbt-seg-modes", role: "radiogroup"');
	});

	it('запрос, прячущий подписи, остаётся привязанным к .dbt-modelabel', () => {
		expect(src).toContain('@container (max-width: 400px){.dbt-modecell .dbt-modelabel{display:none;}}');
	});
});
