import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Request, Response, NextFunction } from 'express';
import express from 'express';

// Register tsx ESM loader so `node server.ts` can resolve extensionless TS imports inside src/services/*
const { register } = await import('tsx/esm/api');
register();

const { dbService } = await import('./src/services/db.ts');
const { parsePdfBytes, parsePdfTextAndIngest } = await import('./src/services/pdfParser.ts');
const {
  generateTemplate1Buffer,
  generateTemplate2Buffer,
  generateTemplate3Buffer,
  generateTemplate4Buffer,
  generateTemplate5Buffer,
} = await import('./src/services/excelExporter.ts');

export interface BackendServerOptions {
  dataDir?: string;
  mountFrontend?: boolean;
}

function sanitizeDownloadFilename(name: string, fallback: string): string {
  const cleaned = String(name || '')
    .replace(/[\r\n"\\/:*?<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .trim();
  return cleaned || fallback;
}

function safeResolveSubdir(baseDir: string, fileName: string): string {
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Unsafe path access rejected');
  }
  return resolved;
}

export async function createBackendApp(options: BackendServerOptions = {}) {
  const app = express();
  app.set('trust proxy', 1);

  const dataDir = path.resolve(process.cwd(), options.dataDir || process.env.KTU_DATA_DIR || 'data');
  const backupsDir = path.join(dataDir, 'backups');
  const dbFilePath = path.join(dataDir, 'ktu-database.json');
  const metaFilePath = path.join(dataDir, 'ktu-meta.json');

  fs.mkdirSync(backupsDir, { recursive: true });

  let revision = 0;
  let updatedAt: string | null = null;
  let existsOnDisk = fs.existsSync(dbFilePath);

  if (fs.existsSync(metaFilePath)) {
    try {
      const metaRaw = JSON.parse(fs.readFileSync(metaFilePath, 'utf8')) as {
        revision?: number;
        updatedAt?: string;
      };
      if (typeof metaRaw.revision === 'number' && metaRaw.revision >= 0) {
        revision = metaRaw.revision;
      }
      if (typeof metaRaw.updatedAt === 'string') {
        updatedAt = metaRaw.updatedAt;
      }
    } catch {
      // ignore corrupted meta
    }
  } else if (existsOnDisk) {
    revision = 1;
    updatedAt = new Date().toISOString();
  }

  const writeAtomicFile = (targetPath: string, content: string) => {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  };

  const writeDiskBackup = (prefix: string, jsonText: string): string => {
    const safePrefix = sanitizeDownloadFilename(prefix, 'ktu_backup');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `${safePrefix}_${stamp}_${Math.random().toString(36).slice(2, 6)}.json`;
    const target = safeResolveSubdir(backupsDir, filename);
    writeAtomicFile(target, jsonText);
    return filename;
  };

  const persistToDisk = (payloadJson: string) => {
    writeAtomicFile(dbFilePath, payloadJson);
    revision += 1;
    updatedAt = new Date().toISOString();
    existsOnDisk = true;
    writeAtomicFile(metaFilePath, JSON.stringify({ revision, updatedAt }, null, 2));
  };

  let initialJson: string | null = null;
  if (existsOnDisk) {
    try {
      initialJson = fs.readFileSync(dbFilePath, 'utf8');
    } catch (err) {
      console.error('Failed to read existing server database file:', err);
    }
  }

  dbService.configureServerPersistence({
    initialJson,
    onPersist: persistToDisk,
    onServerBackup: writeDiskBackup,
  });

  // Security headers on API endpoints
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/api/ingest/pdf', express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '50mb' }));
  app.use('/api', express.json({ limit: '50mb' }));

  const buildSnapshotResponse = () => {
    const snapshot = dbService.getParsedSnapshotObject();
    const serialized = dbService.getSerializedSnapshot();
    return {
      ok: true,
      existsOnDisk,
      revision,
      updatedAt,
      dbBytes: Buffer.byteLength(serialized, 'utf8'),
      snapshot,
    };
  };

  const requireAdminRole = (adminUser: unknown): { id: string; name: string; role?: 'admin' | 'principal' } | null => {
    if (!adminUser || typeof adminUser !== 'object') {
      return { id: 'u_admin_1', name: 'Academic Cell Admin', role: 'admin' };
    }
    const candidate = adminUser as { id?: unknown; name?: unknown; role?: unknown };
    if (candidate.role && candidate.role !== 'admin') {
      return null;
    }
    return {
      id: typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id : 'u_admin_1',
      name: typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name : 'Academic Cell Admin',
      role: 'admin',
    };
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      storage: 'server_disk',
      existsOnDisk,
      revision,
      updatedAt,
      counts: {
        students: dbService.getStudents().length,
        teachers: dbService.getTeachers().length,
        subjects: dbService.getSubjects().length,
        attempts: dbService.getAttempts().length,
        uploadedFiles: dbService.getUploadedFiles().length,
      },
    });
  });

  app.get('/api/db/version', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      existsOnDisk,
      revision,
      updatedAt,
    });
  });

  app.get('/api/db', (_req: Request, res: Response) => {
    res.json(buildSnapshotResponse());
  });

  app.put('/api/db', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const payload =
      body && typeof body === 'object' && body.snapshot && typeof body.snapshot === 'object'
        ? (body.snapshot as Record<string, unknown>)
        : body;

    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.students)) {
      res.status(400).json({ ok: false, error: 'Invalid database snapshot payload (students array required).' });
      return;
    }

    const serialized = JSON.stringify(payload);
    dbService.configureServerPersistence({
      initialJson: serialized,
      onPersist: persistToDisk,
      onServerBackup: writeDiskBackup,
    });
    persistToDisk(dbService.getSerializedSnapshot());

    res.json({
      ok: true,
      revision,
      updatedAt,
      dbBytes: Buffer.byteLength(dbService.getSerializedSnapshot(), 'utf8'),
    });
  });

  app.post('/api/db/bootstrap-if-empty', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || !Array.isArray(body.students)) {
      res.status(400).json({ ok: false, error: 'Invalid bootstrap snapshot payload.' });
      return;
    }

    const alreadyPopulated =
      existsOnDisk ||
      dbService.getStudents().length > 0 ||
      dbService.getAttempts().length > 0 ||
      dbService.getTeachers().length > 0 ||
      dbService.getUploadedFiles().length > 0;

    if (!alreadyPopulated) {
      dbService.configureServerPersistence({
        initialJson: JSON.stringify(body),
        onPersist: persistToDisk,
        onServerBackup: writeDiskBackup,
      });
      persistToDisk(dbService.getSerializedSnapshot());
    }

    res.json(buildSnapshotResponse());
  });

  app.delete('/api/db', (_req: Request, res: Response) => {
    if (dbService.getStudents().length > 0 || dbService.getAttempts().length > 0) {
      writeDiskBackup('ktu_pre_clear_all', dbService.exportFullBackupJson());
    }
    dbService.clearAllData();
    res.json(buildSnapshotResponse());
  });

  app.post('/api/restore', (req: Request, res: Response) => {
    const body = req.body as { jsonText?: unknown; adminUser?: unknown } | undefined;
    if (!body || typeof body.jsonText !== 'string') {
      res.status(400).json({ ok: false, error: 'jsonText string is required.' });
      return;
    }
    const adminUser = requireAdminRole(body.adminUser);
    if (!adminUser) {
      res.status(403).json({ ok: false, error: 'Forbidden: Admin role required.' });
      return;
    }
    const result = dbService.restoreFromBackupJson(body.jsonText, adminUser);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ...result,
      ...buildSnapshotResponse(),
    });
  });

  app.get('/api/backup/download', (_req: Request, res: Response) => {
    const json = dbService.exportFullBackupJson();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `ktu_result_backup_${stamp}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(json);
  });

  app.post('/api/backup/save', (req: Request, res: Response) => {
    try {
      const body = req.body as { prefix?: unknown } | undefined;
      const prefix =
        body && typeof body.prefix === 'string' && body.prefix.trim()
          ? body.prefix.trim()
          : 'ktu_pre_cleanup';
      const json = dbService.exportFullBackupJson();
      const filename = writeDiskBackup(prefix, json);
      const target = safeResolveSubdir(backupsDir, filename);
      const stat = fs.statSync(target);
      res.json({
        ok: true,
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to save server backup' });
    }
  });

  app.get('/api/backups', (_req: Request, res: Response) => {
    try {
      const entries = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir) : [];
      const backups = entries
        .filter((name) => name.endsWith('.json') && !name.includes('.tmp.'))
        .map((filename) => {
          const target = safeResolveSubdir(backupsDir, filename);
          const stat = fs.statSync(target);
          return {
            filename,
            sizeBytes: stat.size,
            createdAt: stat.mtime.toISOString(),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 25);
      res.json({ ok: true, backups });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to list server backups' });
    }
  });

  app.get('/api/backups/file/:filename', (req: Request, res: Response) => {
    try {
      const filename = String(req.params.filename || '').trim();
      if (!filename || filename.includes('/') || filename.includes('\\') || !filename.endsWith('.json')) {
        res.status(400).json({ ok: false, error: 'Invalid backup filename.' });
        return;
      }
      const target = safeResolveSubdir(backupsDir, filename);
      if (!fs.existsSync(target)) {
        res.status(404).json({ ok: false, error: 'Backup file not found.' });
        return;
      }
      const json = fs.readFileSync(target, 'utf8');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${sanitizeDownloadFilename(filename, 'backup.json')}"`);
      res.send(json);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to download backup' });
    }
  });

  app.post('/api/backups/restore', (req: Request, res: Response) => {
    try {
      const body = req.body as { filename?: unknown; adminUser?: unknown } | undefined;
      const filename = body && typeof body.filename === 'string' ? body.filename.trim() : '';
      if (!filename || filename.includes('/') || filename.includes('\\') || !filename.endsWith('.json')) {
        res.status(400).json({ ok: false, error: 'Valid server backup filename is required.' });
        return;
      }
      const adminUser = requireAdminRole(body?.adminUser);
      if (!adminUser) {
        res.status(403).json({ ok: false, error: 'Forbidden: Admin role required.' });
        return;
      }
      const target = safeResolveSubdir(backupsDir, filename);
      if (!fs.existsSync(target)) {
        res.status(404).json({ ok: false, error: 'Server backup file not found.' });
        return;
      }
      if (dbService.getStudents().length > 0 || dbService.getAttempts().length > 0) {
        writeDiskBackup('ktu_pre_restore', dbService.exportFullBackupJson());
      }
      const jsonText = fs.readFileSync(target, 'utf8');
      const result = dbService.restoreFromBackupJson(jsonText, adminUser);
      if (!result.ok) {
        res.status(400).json({ ok: false, error: result.error });
        return;
      }
      res.json({
        ...result,
        ...buildSnapshotResponse(),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to restore server backup' });
    }
  });

  app.post('/api/ingest/pdf', async (req: Request, res: Response) => {
    try {
      let bytes: Uint8Array;
      let fileName = 'uploaded.pdf';
      let forceReingest = false;
      let adminUser = { id: 'u_admin_1', name: 'Academic Cell Admin' };

      if (Buffer.isBuffer(req.body)) {
        bytes = new Uint8Array(req.body);
        const rawHeaderName = req.header('x-file-name');
        if (rawHeaderName) {
          try {
            fileName = decodeURIComponent(rawHeaderName);
          } catch {
            fileName = rawHeaderName;
          }
        }
        forceReingest = req.header('x-force-reingest') === 'true';
        const hAdminId = req.header('x-admin-id');
        const hAdminName = req.header('x-admin-name');
        if (hAdminId) {
          try {
            adminUser.id = decodeURIComponent(hAdminId);
          } catch {
            adminUser.id = hAdminId;
          }
        }
        if (hAdminName) {
          try {
            adminUser.name = decodeURIComponent(hAdminName);
          } catch {
            adminUser.name = hAdminName;
          }
        }
      } else if (req.body && typeof req.body === 'object' && typeof req.body.fileBase64 === 'string') {
        const buf = Buffer.from(req.body.fileBase64, 'base64');
        bytes = new Uint8Array(buf);
        if (typeof req.body.fileName === 'string' && req.body.fileName.trim()) {
          fileName = req.body.fileName.trim();
        }
        forceReingest = Boolean(req.body.forceReingest);
        const validated = requireAdminRole(req.body.adminUser);
        if (!validated) {
          res.status(403).json({ ok: false, error: 'Forbidden: Admin role required.' });
          return;
        }
        adminUser = { id: validated.id, name: validated.name };
      } else {
        res.status(400).json({ ok: false, error: 'PDF binary body or fileBase64 payload is required.' });
        return;
      }

      if (bytes.byteLength === 0) {
        res.status(400).json({ ok: false, error: 'Empty PDF payload.' });
        return;
      }

      const parseResult = await parsePdfBytes(bytes, fileName, bytes.byteLength, adminUser, forceReingest);
      res.json({
        parseResult,
        ...buildSnapshotResponse(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'PDF parsing failed on server.',
      });
    }
  });

  app.post('/api/ingest/pdf-text', (req: Request, res: Response) => {
    const body = req.body as {
      fileName?: unknown;
      fileHash?: unknown;
      fileSize?: unknown;
      text?: unknown;
      metadata?: unknown;
      adminUser?: unknown;
      forceReingest?: unknown;
    } | undefined;

    if (!body || typeof body.text !== 'string' || typeof body.fileName !== 'string' || typeof body.fileHash !== 'string') {
      res.status(400).json({ ok: false, error: 'fileName, fileHash, and text strings are required.' });
      return;
    }
    const adminUser = requireAdminRole(body.adminUser);
    if (!adminUser) {
      res.status(403).json({ ok: false, error: 'Forbidden: Admin role required.' });
      return;
    }

    const parseResult = parsePdfTextAndIngest({
      fileName: body.fileName,
      fileHash: body.fileHash,
      fileSize: typeof body.fileSize === 'number' ? body.fileSize : Buffer.byteLength(body.text, 'utf8'),
      text: body.text,
      metadata: (body.metadata && typeof body.metadata === 'object' ? body.metadata : null) as Record<string, unknown> | null,
      adminUser: { id: adminUser.id, name: adminUser.name },
      forceReingest: Boolean(body.forceReingest),
    });

    res.json({
      parseResult,
      ...buildSnapshotResponse(),
    });
  });

  app.post('/api/ingest/student-list', (req: Request, res: Response) => {
    const body = req.body as {
      fileName?: unknown;
      fileHash?: unknown;
      fileSize?: unknown;
      operations?: unknown;
      adminUser?: unknown;
    } | undefined;

    if (!body || typeof body.fileName !== 'string' || typeof body.fileHash !== 'string' || !Array.isArray(body.operations)) {
      res.status(400).json({ ok: false, error: 'Invalid student list import payload.' });
      return;
    }
    const adminUser = requireAdminRole(body.adminUser);
    if (!adminUser) {
      res.status(403).json({ ok: false, error: 'Forbidden: Admin role required.' });
      return;
    }

    const committed = dbService.commitStudentListImport({
      fileName: body.fileName,
      fileHash: body.fileHash,
      fileSize: typeof body.fileSize === 'number' ? body.fileSize : 0,
      operations: body.operations as Parameters<typeof dbService.commitStudentListImport>[0]['operations'],
      adminUser: { id: adminUser.id, name: adminUser.name },
    });

    res.json({
      committed,
      ...buildSnapshotResponse(),
    });
  });

  // --- Shared Templates 1-5 Report Rules & Excel Exports ---
  app.get('/api/reports/template1/export', async (req: Request, res: Response) => {
    try {
      const teacherId = String(req.query.teacherId || '').trim();
      if (!teacherId) {
        res.status(400).json({ ok: false, error: 'teacherId is required' });
        return;
      }
      const bytes = await generateTemplate1Buffer(teacherId);
      const teacher = dbService.getTeachers().find((t) => t.id === teacherId);
      const filename = sanitizeDownloadFilename(
        `Template_1_Faculty_History_${teacher?.name || 'Faculty'}.xlsx`,
        'Template_1_Faculty_History.xlsx'
      );
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(Buffer.from(bytes));
    } catch (err) {
      res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  app.get('/api/reports/template1/:teacherId', (req: Request, res: Response) => {
    const teacherId = String(req.params.teacherId || '').trim();
    const data = dbService.getFacultyPerformanceHistory(teacherId);
    if (!data) {
      res.status(404).json({ ok: false, error: 'Faculty not found' });
      return;
    }
    res.json({ ok: true, data });
  });

  app.get('/api/reports/template2', (req: Request, res: Response) => {
    const batchName = String(req.query.batchName || '').trim();
    const branchCode = typeof req.query.branchCode === 'string' && req.query.branchCode.trim()
      ? req.query.branchCode.trim()
      : undefined;
    if (!batchName) {
      res.status(400).json({ ok: false, error: 'batchName is required' });
      return;
    }
    res.json({ ok: true, data: dbService.getSupplementaryStatus(batchName, branchCode) });
  });

  app.get('/api/reports/template2/export', async (req: Request, res: Response) => {
    try {
      const batchName = String(req.query.batchName || '').trim();
      const branchCode = typeof req.query.branchCode === 'string' && req.query.branchCode.trim()
        ? req.query.branchCode.trim()
        : undefined;
      if (!batchName) {
        res.status(400).json({ ok: false, error: 'batchName is required' });
        return;
      }
      const bytes = await generateTemplate2Buffer(batchName, branchCode);
      const filename = sanitizeDownloadFilename(
        `Template_2_Supplementary_Status_${batchName}_${branchCode || 'ALL'}.xlsx`,
        'Template_2_Supplementary_Status.xlsx'
      );
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(Buffer.from(bytes));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  app.get('/api/reports/template3', (req: Request, res: Response) => {
    const academicYear = String(req.query.academicYear || '').trim();
    if (!academicYear) {
      res.status(400).json({ ok: false, error: 'academicYear is required' });
      return;
    }
    res.json({ ok: true, data: dbService.getProgramSemesterWise(academicYear) });
  });

  app.get('/api/reports/template3/export', async (req: Request, res: Response) => {
    try {
      const academicYear = String(req.query.academicYear || '').trim();
      if (!academicYear) {
        res.status(400).json({ ok: false, error: 'academicYear is required' });
        return;
      }
      const bytes = await generateTemplate3Buffer(academicYear);
      const filename = sanitizeDownloadFilename(
        `Template_3_Program_Semester_Wise_${academicYear}.xlsx`,
        'Template_3_Program_Semester_Wise.xlsx'
      );
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(Buffer.from(bytes));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  app.get('/api/reports/template4', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      data: dbService.getGraduationStatistics(),
      diagnostics: dbService.getGraduationStatisticsDiagnostics(),
    });
  });

  app.get('/api/reports/template4/export', async (_req: Request, res: Response) => {
    try {
      const bytes = await generateTemplate4Buffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Template_4_Graduation_Statistics_15Years.xlsx"');
      res.send(Buffer.from(bytes));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  app.get('/api/reports/template5', (req: Request, res: Response) => {
    const semester = Number(req.query.semester);
    const programName = String(req.query.programName || 'Engineering').trim();
    const branchCode = String(req.query.branchCode || '').trim();
    const batchName = String(req.query.batchName || '').trim();
    const academicYear = String(req.query.academicYear || '').trim();
    if (!Number.isInteger(semester) || semester < 1 || semester > 8 || !branchCode || !batchName || !academicYear) {
      res.status(400).json({ ok: false, error: 'semester (1..8), branchCode, batchName, and academicYear are required.' });
      return;
    }
    res.json({
      ok: true,
      data: dbService.getCourseWiseFacultyWisePerformance(semester, programName, branchCode, batchName, academicYear),
    });
  });

  app.get('/api/reports/template5/export', async (req: Request, res: Response) => {
    try {
      const semester = Number(req.query.semester);
      const programName = String(req.query.programName || 'Engineering').trim();
      const branchCode = String(req.query.branchCode || '').trim();
      const batchName = String(req.query.batchName || '').trim();
      const academicYear = String(req.query.academicYear || '').trim();
      if (!Number.isInteger(semester) || semester < 1 || semester > 8 || !branchCode || !batchName || !academicYear) {
        res.status(400).json({ ok: false, error: 'semester (1..8), branchCode, batchName, and academicYear are required.' });
        return;
      }
      const bytes = await generateTemplate5Buffer(semester, programName, branchCode, batchName, academicYear);
      const filename = sanitizeDownloadFilename(
        `Template_5_Course_Faculty_Wise_S${semester}_${branchCode}.xlsx`,
        `Template_5_Course_Faculty_Wise_S${semester}.xlsx`
      );
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(Buffer.from(bytes));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  if (options.mountFrontend !== false) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        plugins: [
          {
            name: 'disable-hmr-client-websocket',
            enforce: 'post',
            transform(code, id) {
              if (id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs')) {
                return {
                  code: code.replace(
                    'transport.connect(createHMRHandler(handleMessage));',
                    '/* HMR WebSocket connection disabled in middleware mode */'
                  ),
                  map: null,
                };
              }
            },
          },
        ],
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return app;
}

const isEntryPoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryPoint) {
  const port = Number(process.env.PORT) || 3000;
  const app = await createBackendApp({ mountFrontend: true });
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}
