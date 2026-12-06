import { Router } from 'express';
import { z } from 'zod';
import path from 'node:path';
import { mkdir, writeFile, access } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { prisma, serverRoot } from '../../db.js';
import { assert } from '../../utils/errors.js';

export const uploadsRouter = Router();
const uploadDir = path.join(serverRoot, 'uploads');
uploadsRouter.post('/', async (req, res) => {
  const { dataUrl } = z.object({ dataUrl: z.string().max(2_900_000) }).parse(req.body);
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  assert(match, 'Upload a PNG, JPEG, or WebP image.');
  const bytes = Buffer.from(match[2], 'base64');
  assert(bytes.length > 0 && bytes.length <= 2 * 1024 * 1024, 'Images must be under 2 MB.');
  const valid =
    match[1] === 'png'
      ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : match[1] === 'jpeg'
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  assert(valid, 'Image content does not match its file type.');
  const name = `${req.user!.stationId}--${req.user!.id}--${randomUUID()}.${match[1] === 'jpeg' ? 'jpg' : match[1]}`;
  await mkdir(uploadDir, { recursive: true });
  await writeFile(path.join(uploadDir, name), bytes, { flag: 'wx' });
  res.status(201).json({ path: `/api/uploads/${name}` });
});
uploadsRouter.get('/:name', async (req, res) => {
  const name = String(req.params.name);
  assert(
    /^[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(name) && name.startsWith(`${req.user!.stationId}--`),
    'Image not found.',
    404,
  );
  const url = `/api/uploads/${name}`;
  let allowed =
    req.user!.role !== 'EMPLOYEE' || name.startsWith(`${req.user!.stationId}--${req.user!.id}--`);
  if (!allowed && req.user!.employeeId) {
    const employeeId = req.user!.employeeId;
    const [task, incident] = await Promise.all([
      prisma.task.count({
        where: {
          stationId: req.user!.stationId,
          referenceImage: url,
          assignments: { some: { employeeId } },
        },
      }),
      prisma.incident.count({
        where: {
          stationId: req.user!.stationId,
          image: url,
          OR: [{ employeeId }, { assignedEmployeeId: employeeId }],
        },
      }),
    ]);
    allowed = task + incident > 0;
  }
  assert(allowed, 'You do not have access to this image.', 403);
  try {
    await access(path.join(uploadDir, name));
  } catch {
    assert(false, 'Image not found.', 404);
  }
  res.set('Cache-Control', 'private, max-age=300');
  res.sendFile(path.join(uploadDir, name));
});
