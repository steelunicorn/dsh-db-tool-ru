/**
 * Журнал аудита: карточка раскрывается в конец списка подключений, поэтому после
 * открытия её нужно подтянуть в видимую область — иначе на длинном списке кнопка
 * выглядит «без реакции».
 *
 * Контракт (уровень исходника, как и соседние клиентские специи):
 * - карточка журнала несёт `ref`, а эффект вызывает `scrollIntoView({ block: "nearest" })`;
 * - зависимость эффекта включает `audit`: ответ приходит позже и карточка вырастает,
 *   без второй прокрутки таблица остаётся под сгибом;
 * - прокрутка не запускается при закрытом журнале.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

let src = '';

beforeAll(() => {
	src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../client/client.js'), 'utf8');
});

describe('журнал аудита прокручивается к карточке', () => {
	it('карточка журнала получает ref, эффект прокручивает её с block: nearest', () => {
		expect(src).toContain('const auditCardRef = React.useRef(null);');
		expect(src).toContain('{ className: "dbt-card", ref: auditCardRef, style: { animation: "dbt-in .22s var(--dbt-ease)" } },');
		expect(src).toContain('el.scrollIntoView({ block: "nearest" });');
	});

	it('эффект не прокручивает закрытый журнал и перезапускается на новые записи', () => {
		expect(src).toContain('if (!auditOpen) return;');
		expect(src).toContain('}, [auditOpen, audit]);');
	});

	it('прокрутка мгновенная: smooth не используется (reduced-motion выключен глобально)', () => {
		expect(src).not.toContain('scrollIntoView({ block: "nearest", behavior: "smooth" })');
	});
});
