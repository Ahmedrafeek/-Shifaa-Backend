import type { NextFunction, Request, Response } from 'express'
import jwt, { type JwtPayload } from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'

export type AuthUser = {
  id: string
  role: 'MANAGER' | 'DOCTOR' | 'RECEPTIONIST' | 'PATIENT'
  fullName: string
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthUser
    }
  }
}

export function hashPassword(password: string) {
  return bcrypt.hash(password, 12)
}

export function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash)
}

export function createAccessToken(user: AuthUser) {
  return jwt.sign(user, process.env.JWT_ACCESS_SECRET || 'development-access-secret', {
    expiresIn: process.env.ACCESS_TOKEN_TTL || '15m'
  } as jwt.SignOptions)
}

export function createRefreshToken() {
  return crypto.randomBytes(48).toString('hex')
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies?.accessToken
  if (!token) {
    res.status(401).json({ message: 'يجب تسجيل الدخول أولاً' })
    return
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET || 'development-access-secret') as JwtPayload
    req.auth = { id: payload.id, role: payload.role, fullName: payload.fullName }
    next()
  } catch {
    res.status(401).json({ message: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجددًا' })
  }
}

export function authorize(...roles: AuthUser['role'][]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      res.status(403).json({ message: 'ليس لديك صلاحية تنفيذ هذا الإجراء' })
      return
    }
    next()
  }
}
