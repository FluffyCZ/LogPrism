import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LogIndexer } from '../src/engine/indexer';
import { parseEntryForDetail, parseEntryForRow } from '../src/engine/parsers/index';
import { parseJsonLine } from '../src/engine/parsers/jsonl';
import { parseLogfmtLine } from '../src/engine/parsers/logfmt';
import { parsePlaintextLine } from '../src/engine/parsers/plaintext';
import { extractSourceLinks } from '../src/engine/parsers/sourceLinks';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(currentDir, 'fixtures');

describe('hybrid log parsers', () => {
  it('parses JSONL entries including Pino numeric levels, nested log.level, err.message, and malformed fallback', async () => {
    const indexer = new LogIndexer(path.join(fixturesDir, 'jsonl.jsonl'));
    const stats = await indexer.index();

    expect(stats.totalLines).toBe(9);
    expect(stats.totalEntries).toBe(9);

    const rows = await indexer.readEntrySlice([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rows[0]).toMatchObject({
      format: 'json',
      level: 'info',
      logger: 'gateway',
      message: 'HTTP server listening',
      hasStructuredData: true,
    });
    expect(rows[0]?.timestampMs).toBe(Date.parse('2026-01-15T08:00:00.100Z'));

    // Pino level 20 (debug) with epoch ms
    expect(rows[1]).toMatchObject({
      format: 'json',
      level: 'debug',
      logger: 'pino-worker',
      message: 'Loaded routing table',
      timestampMs: 1768464001250,
    });

    // Pino level 30 (info) with epoch seconds
    expect(rows[2]).toMatchObject({
      format: 'json',
      level: 'info',
      timestampMs: 1768464002000,
    });

    // `lvl` + `message` + `component`
    expect(rows[3]).toMatchObject({
      format: 'json',
      level: 'warn',
      logger: 'cache',
      message: 'Cache miss spike detected',
    });

    // Nested `log.level` + `err.message` + `@timestamp`
    expect(rows[4]).toMatchObject({
      format: 'json',
      level: 'error',
      logger: 'billing',
      message: 'Upstream payment gateway timed out',
    });

    // Pino level 60 (fatal)
    expect(rows[5]?.level).toBe('fatal');
    // `severity` TRACE
    expect(rows[6]?.level).toBe('trace');
    // Malformed JSON gracefully falls back to plaintext without swallowing next line
    expect(rows[7]?.format).toBe('plaintext');
    expect(rows[7]?.level).toBe('unknown');
    // Valid line immediately after malformed JSON is parsed cleanly as JSONL
    expect(rows[8]).toMatchObject({
      format: 'json',
      level: 'debug',
      logger: 'gateway',
      message: 'Health probe ok',
    });

    const detail = await indexer.readEntryDetail(4);
    expect(detail?.fields).toMatchObject({
      logger: 'billing',
      err: { code: 'E_TIMEOUT', message: 'Upstream payment gateway timed out' },
      user: { id: 'usr_42', tier: 'pro' },
    });
  });

  it('parses logfmt lines with quoted values and escaped quotes while ignoring plaintext with trailing k=v', async () => {
    const indexer = new LogIndexer(path.join(fixturesDir, 'logfmt.log'));
    const stats = await indexer.index();

    expect(stats.totalLines).toBe(6);
    expect(stats.totalEntries).toBe(6);

    const rows = await indexer.readEntrySlice([0, 1, 2, 3, 4, 5]);
    expect(rows[0]).toMatchObject({
      format: 'logfmt',
      level: 'info',
      logger: 'ingest',
      message: 'Pipeline initialized',
      hasStructuredData: true,
    });
    expect(rows[1]?.message).toBe('Opening partition "part-01"');
    expect(rows[2]?.level).toBe('warn');
    expect(rows[3]?.level).toBe('error');
    expect(rows[4]).toMatchObject({
      level: 'fatal',
      timestampMs: 1768467605000,
    });
    expect(rows[5]).toMatchObject({
      level: 'trace',
      logger: 'metrics',
      timestampMs: null,
    });

    const detail = await indexer.readEntryDetail(3);
    expect(detail?.fields).toEqual({
      ts: '2026-01-15T09:00:03.900Z',
      level: 'error',
      service: 'storage',
      caller: 'src/storage/writer.go:142',
      msg: 'Disk flush failed',
      err: 'no space left',
      retries: '3',
    });
    expect(detail?.sourceLinks).toEqual([
      {
        filePath: 'src/storage/writer.go',
        line: 142,
        rawMatch: 'src/storage/writer.go:142',
      },
    ]);

    // Plaintext with trailing k=v must NOT be misclassified as logfmt
    expect(
      parseLogfmtLine('2026-01-15T08:00:00.001Z INFO  [boot] Service starting version=1.4.2'),
    ).toBeNull();
  });

  it('folds Python, Java Caused by, and JS/TS multiline stack traces into single logical entries', async () => {
    const indexer = new LogIndexer(path.join(fixturesDir, 'multiline-stacktrace.log'));
    const stats = await indexer.index();

    // 20 physical lines -> 5 logical entries (1 info + 3 folded traces + 1 info)
    expect(stats.totalLines).toBe(20);
    expect(stats.totalEntries).toBe(5);

    const rows = await indexer.readEntrySlice([0, 1, 2, 3, 4]);
    expect(rows[0]).toMatchObject({
      lineNumber: 1,
      lineCount: 1,
      isMultiline: false,
      level: 'info',
    });
    expect(rows[1]).toMatchObject({
      lineNumber: 2,
      lineCount: 7,
      isMultiline: true,
      level: 'error',
    });
    expect(rows[2]).toMatchObject({
      lineNumber: 9,
      lineCount: 7,
      isMultiline: true,
      level: 'error',
    });
    expect(rows[3]).toMatchObject({
      lineNumber: 16,
      lineCount: 4,
      isMultiline: true,
      level: 'error',
    });
    expect(rows[4]).toMatchObject({
      lineNumber: 20,
      lineCount: 1,
      isMultiline: false,
      level: 'info',
    });

    const pythonDetail = await indexer.readEntryDetail(1);
    expect(pythonDetail?.raw).toContain('Traceback (most recent call last):');
    expect(pythonDetail?.raw).toContain('ValueError: invalid batch size: -1');
    expect(pythonDetail?.sourceLinks).toEqual([
      {
        filePath: 'src/worker/runner.py',
        line: 42,
        rawMatch: 'File "src/worker/runner.py", line 42',
      },
      {
        filePath: 'src/worker/batch.py',
        line: 108,
        rawMatch: 'File "src/worker/batch.py", line 108',
      },
    ]);

    const javaDetail = await indexer.readEntryDetail(2);
    expect(javaDetail?.raw).toContain('Caused by: java.net.SocketTimeoutException');
    expect(javaDetail?.raw).toContain('... 14 more');
    expect(javaDetail?.sourceLinks).toEqual([
      { filePath: 'OrderService.java', line: 84, rawMatch: 'OrderService.java:84' },
      { filePath: 'OrderController.java', line: 41, rawMatch: 'OrderController.java:41' },
      { filePath: 'SocketInputStream.java', line: 186, rawMatch: 'SocketInputStream.java:186' },
    ]);

    const jsDetail = await indexer.readEntryDetail(3);
    expect(jsDetail?.sourceLinks).toEqual([
      { filePath: 'src/api/users.ts', line: 42, column: 10, rawMatch: 'src/api/users.ts:42:10' },
      {
        filePath: 'src/api/router.ts',
        line: 118,
        column: 19,
        rawMatch: 'src/api/router.ts:118:19',
      },
    ]);
  });

  it('handles mixed messy logs with embedded JSON, syslog, bracketed timestamps, multiline JSON, and timestamp-less lines', async () => {
    const indexer = new LogIndexer(path.join(fixturesDir, 'mixed-messy.log'));
    const stats = await indexer.index();

    // 13 physical lines -> 10 logical entries (4-line Event dump JSON folds into 1 entry)
    expect(stats.totalLines).toBe(13);
    expect(stats.totalEntries).toBe(10);

    const rows = await indexer.readEntrySlice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // Line 1: standalone banner without timestamp/level
    expect(rows[0]).toMatchObject({ timestampMs: null, level: 'unknown', format: 'plaintext' });
    // Line 2: bracketed datetime with comma milliseconds
    expect(rows[1]).toMatchObject({
      timestampMs: Date.UTC(2026, 0, 15, 11, 0, 0, 250),
      level: 'info',
      logger: 'boot',
    });
    // Line 3: plaintext with embedded JSON
    expect(rows[2]).toMatchObject({
      level: 'warn',
      logger: 'http',
      format: 'plaintext',
      hasStructuredData: true,
    });
    // Line 4: JSONL
    expect(rows[3]).toMatchObject({ format: 'json', level: 'error', logger: 'auth' });
    // Line 5: logfmt
    expect(rows[4]).toMatchObject({ format: 'logfmt', level: 'debug', logger: 'cache' });
    // Line 6: syslog timestamp + inline ERROR
    expect(rows[5]?.timestampMs).not.toBeNull();
    expect(rows[5]?.level).toBe('error');
    // Line 7: standalone note without timestamp
    expect(rows[6]).toMatchObject({ timestampMs: null, level: 'unknown' });
    // Line 8: standalone ERROR without timestamp
    expect(rows[7]).toMatchObject({ timestampMs: null, level: 'error' });
    // Lines 9-12: multiline embedded JSON folded into 1 entry with structured data flag
    expect(rows[8]).toMatchObject({
      lineNumber: 9,
      lineCount: 4,
      isMultiline: true,
      hasStructuredData: true,
      level: 'info',
      logger: 'audit',
    });
    // Line 13: final shutdown line
    expect(rows[9]).toMatchObject({ lineNumber: 13, lineCount: 1, level: 'info' });

    const embeddedDetail = await indexer.readEntryDetail(2);
    expect(embeddedDetail?.fields).toEqual({
      route: '/api/v1/items',
      status: 200,
      latencyMs: 1450,
    });

    const multilineJsonDetail = await indexer.readEntryDetail(8);
    expect(multilineJsonDetail?.fields).toEqual({
      event: 'user.login',
      actor: 'user_007',
    });
  });

  it('extracts Node/TS/JS, Python, Java, C#, and generic source links without false positives', () => {
    const sample = [
      'Error connecting to https://api.example.com:8443/v1 from 127.0.0.1:8080 at 10:15:30',
      '  at processOrder (C:\\repo\\src\\orders\\service.ts:91:14)',
      '  at File "/srv/app/jobs/sync.py", line 204, in run',
      '  at com.demo.Billing.charge(Billing.java:57)',
      '  at Demo.Worker.Run() in C:\\src\\Worker\\Runner.cs:line 312',
      '  failed in ./scripts/migrate.sql:18',
      '  duplicate ref (C:\\repo\\src\\orders\\service.ts:91:14)',
    ].join('\n');

    const links = extractSourceLinks(sample);
    expect(links).toEqual([
      {
        filePath: 'C:\\repo\\src\\orders\\service.ts',
        line: 91,
        column: 14,
        rawMatch: 'C:\\repo\\src\\orders\\service.ts:91:14',
      },
      {
        filePath: '/srv/app/jobs/sync.py',
        line: 204,
        rawMatch: 'File "/srv/app/jobs/sync.py", line 204',
      },
      {
        filePath: 'Billing.java',
        line: 57,
        rawMatch: 'Billing.java:57',
      },
      {
        filePath: 'C:\\src\\Worker\\Runner.cs',
        line: 312,
        rawMatch: 'in C:\\src\\Worker\\Runner.cs:line 312',
      },
      {
        filePath: './scripts/migrate.sql',
        line: 18,
        rawMatch: './scripts/migrate.sql:18',
      },
    ]);

    expect(parseJsonLine('not json')).toBeNull();
    expect(parsePlaintextLine('WARNING: low disk', false).level).toBe('warn');
    expect(parseEntryForRow('FATAL: kernel panic').level).toBe('fatal');
    expect(parseEntryForDetail('INFO ok {"k":"v"}').fields).toEqual({ k: 'v' });
  });
});
