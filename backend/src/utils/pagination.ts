import { Request, Response } from 'express';

export function getPagination(
  req: Request,
  res: Response,
  defaultLimit: number
): { page: number; limit: number } | null {
  const page = req.query.page ?? '1';
  const limit = req.query.limit ?? String(defaultLimit);
  if (
    typeof page !== 'string' ||
    typeof limit !== 'string' ||
    !/^[1-9]\d*$/.test(page) ||
    !/^[1-9]\d*$/.test(limit) ||
    !Number.isSafeInteger(Number(page)) ||
    Number(page) > 1000000 ||
    Number(limit) > 100
  ) {
    res.status(400).json({ success: false, error: 'Invalid pagination parameters' });
    return null;
  }
  return { page: Number(page), limit: Number(limit) };
}
