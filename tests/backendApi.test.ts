/**
 * Integration tests verifying shared Express backend persistence, PDF parsing,
 * student list import, reg-no mismatch protection, and Templates 1-5 report/export rules.
 * Run with: npx tsx --test tests/backendApi.test.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createBackendApp } from '../server';
import { dbService } from '../src/services/db';

const ADMIN_USER = { id: 'u_test_admin', name: 'Test Admin', role: 'admin' as const };

test('Backend API: persists PDF ingestion, student list import, and Templates 1-5 across server restarts', async () => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ktu-backend-test-'));

  try {
    const app1 = await createBackendApp({ dataDir: tmpDataDir, mountFrontend: false });
    const server1 = await new Promise<import('node:http').Server>((resolve) => {
      const s = app1.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port1 = (server1.address() as AddressInfo).port;
      const baseUrl1 = `http://127.0.0.1:${port1}`;

      // 1. Fresh server starts empty
      const healthRes = await fetch(`${baseUrl1}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean; counts: { students: number } };
      assert.equal(health.ok, true);
      assert.equal(health.counts.students, 0);

      // 2. Import student list with distinct register numbers
      const importRes = await fetch(`${baseUrl1}/api/ingest/student-list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: 'me_2022_list.xlsx',
          fileHash: 'hash_me_list_1',
          fileSize: 512,
          operations: [
            {
              type: 'create',
              name: 'ATHUL REJI',
              registerNumber: 'NIE22MC012',
              admissionNumber: '22MC012',
              branchCode: 'MC',
              batchName: '2022-2026',
            },
            {
              type: 'create',
              name: 'HALEEL K N',
              registerNumber: 'NIE22MC016',
              admissionNumber: '22MC016',
              branchCode: 'MC',
              batchName: '2022-2026',
            },
          ],
          adminUser: ADMIN_USER,
        }),
      });
      assert.equal(importRes.status, 200);
      const importBody = (await importRes.json()) as { committed: { created: number; updated: number }; revision: number };
      assert.equal(importBody.committed.created, 2);
      assert.ok(importBody.revision >= 1);

      // 3. Upload actual Course Book PDF & Grade Card PDF directly to /api/ingest/pdf
      const courseBookBytes = fs.readFileSync(
        path.join(process.cwd(), 'public/assets/aistudio/Course_Book_Report__Generated_on_18_09_2026_10_54_AM___1__2be4ea6d.pdf')
      );
      const cbRes = await fetch(`${baseUrl1}/api/ingest/pdf`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-File-Name': encodeURIComponent('Course_Book_S1_CS.pdf'),
        },
        body: courseBookBytes,
      });
      assert.equal(cbRes.status, 200);
      const cbBody = (await cbRes.json()) as { parseResult: { fileType: string; teachersAdded: number } };
      assert.equal(cbBody.parseResult.fileType, 'course_book');
      assert.ok(cbBody.parseResult.teachersAdded >= 5);

      const gradeCardBytes = fs.readFileSync(
        path.join(process.cwd(), 'public/assets/aistudio/coursewiseReport__Generated_on_18_09_2026_10_40_AM__eca0fbfa.pdf')
      );
      const gcRes = await fetch(`${baseUrl1}/api/ingest/pdf`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-File-Name': encodeURIComponent('Grade_Card_S1_MC.pdf'),
        },
        body: gradeCardBytes,
      });
      assert.equal(gcRes.status, 200);
      const gcBody = (await gcRes.json()) as {
        parseResult: { fileType: string; attemptsAdded: number; matchedExisting: number };
        snapshot: { students: Array<{ registerNumber: string }>; teachers: Array<{ id: string }> };
      };
      assert.equal(gcBody.parseResult.fileType, 'semester_grade_card');
      assert.ok(gcBody.parseResult.matchedExisting >= 2);
      assert.ok(gcBody.parseResult.attemptsAdded >= 10);

      // 4. Verify Templates 1-5 APIs & Excel export on backend
      const teacherId = gcBody.snapshot.teachers[0].id;
      const t1Res = await fetch(`${baseUrl1}/api/reports/template1/${encodeURIComponent(teacherId)}`);
      assert.equal(t1Res.status, 200);
      const t1Export = await fetch(`${baseUrl1}/api/reports/template1/export?teacherId=${encodeURIComponent(teacherId)}`);
      assert.equal(t1Export.status, 200);
      assert.match(t1Export.headers.get('content-type') || '', /spreadsheetml/);
      assert.ok((await t1Export.arrayBuffer()).byteLength > 2000);

      const t2Res = await fetch(`${baseUrl1}/api/reports/template2?batchName=2022-2026&branchCode=MC`);
      assert.equal(t2Res.status, 200);

      const t3Res = await fetch(`${baseUrl1}/api/reports/template3?academicYear=2022-23`);
      assert.equal(t3Res.status, 200);

      const t4Res = await fetch(`${baseUrl1}/api/reports/template4`);
      assert.equal(t4Res.status, 200);

      const t5Res = await fetch(
        `${baseUrl1}/api/reports/template5?semester=1&programName=Mechatronics&branchCode=MC&batchName=2022-2026&academicYear=2022-2023`
      );
      assert.equal(t5Res.status, 200);

      // 5. Verify reg-no mismatch rejection in resolvePdfReviewLink
      const mismatchCheck = dbService.resolvePdfReviewLink(
        'non_existent',
        'stu',
        ADMIN_USER
      );
      assert.equal(mismatchCheck.ok, false);

      // 6. Verify server auto-backup save, listing, download, and restore
      const saveBackupRes = await fetch(`${baseUrl1}/api/backup/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix: 'ktu_pre_cleanup_test' }),
      });
      assert.equal(saveBackupRes.status, 200);
      const saveBackupBody = (await saveBackupRes.json()) as { ok: boolean; filename: string };
      assert.equal(saveBackupBody.ok, true);
      assert.ok(saveBackupBody.filename.startsWith('ktu_pre_cleanup_test_'));

      const listBackupsRes = await fetch(`${baseUrl1}/api/backups`);
      assert.equal(listBackupsRes.status, 200);
      const listBackupsBody = (await listBackupsRes.json()) as {
        ok: boolean;
        backups: Array<{ filename: string }>;
      };
      assert.equal(listBackupsBody.ok, true);
      assert.ok(listBackupsBody.backups.some((b) => b.filename === saveBackupBody.filename));

      const restoreBackupRes = await fetch(`${baseUrl1}/api/backups/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: saveBackupBody.filename, adminUser: ADMIN_USER }),
      });
      assert.equal(restoreBackupRes.status, 200);
      const restoreBackupBody = (await restoreBackupRes.json()) as {
        ok: boolean;
        data?: { students: number };
      };
      assert.equal(restoreBackupBody.ok, true);
      assert.ok((restoreBackupBody.data?.students || 0) >= 2);
    } finally {
      await new Promise<void>((resolve) => server1.close(() => resolve()));
    }

    // 6. Simulate a completely new server restart & different client visiting website
    dbService.configureServerPersistence({ initialJson: null, onPersist: () => {} });
    const app2 = await createBackendApp({ dataDir: tmpDataDir, mountFrontend: false });
    const server2 = await new Promise<import('node:http').Server>((resolve) => {
      const s = app2.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port2 = (server2.address() as AddressInfo).port;
      const dbRes = await fetch(`http://127.0.0.1:${port2}/api/db`);
      assert.equal(dbRes.status, 200);
      const dbJson = (await dbRes.json()) as {
        existsOnDisk: boolean;
        revision: number;
        snapshot: { students: Array<{ registerNumber: string }>; teachers: Array<{ id: string }>; attempts: unknown[] };
      };
      assert.equal(dbJson.existsOnDisk, true);
      assert.ok(dbJson.revision >= 3);
      assert.ok(dbJson.snapshot.students.some((s) => s.registerNumber === 'NIE22MC012'));
      assert.ok(dbJson.snapshot.teachers.length >= 5);
      assert.ok(dbJson.snapshot.attempts.length >= 10);
    } finally {
      await new Promise<void>((resolve) => server2.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});
