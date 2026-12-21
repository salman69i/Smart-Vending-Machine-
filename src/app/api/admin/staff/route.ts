import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/db';
import { PERMISSIONS, STAFF_ROLES } from '@/lib/shared';
import { bdPhoneSchema } from '@/lib/validation';
import { hashPassword, requirePermission } from '@/server/auth';
import { fail, handleApiError, ok } from '@/server/http';

const createStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: bdPhoneSchema,
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must include at least one letter')
    .regex(/\d/, 'Password must include at least one number'),
  roleName: z.string().trim().min(2),
  title: z.string().trim().min(2).max(100),
  branchId: z.string().cuid(),
});

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.ADMIN_DASHBOARD_VIEW, req);
    const [staff, roles] = await Promise.all([
      prisma.user.findMany({
        where: { staffProfile: { isNot: null } },
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
          status: true,
          staffProfile: true,
          roles: { include: { role: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.role.findMany({
        include: { permissions: { include: { permission: true } } },
        orderBy: { name: 'asc' },
      }),
    ]);
    return ok({ staff, roles });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.STAFF_MANAGE, req);
    const body = createStaffSchema.parse(await req.json());
    const phone = body.phone;
    if (!STAFF_ROLES.includes(body.roleName as never)) {
      return fail('INVALID_ROLE', 'Invalid staff role', 400);
    }
    const role = await prisma.role.findUniqueOrThrow({ where: { name: body.roleName } });
    const passwordHash = await hashPassword(body.password);

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          fullName: body.fullName,
          phone,
          email: body.email ? body.email.toLowerCase() : null,
          passwordHash,
          phoneVerified: true,
          status: 'ACTIVE',
        },
      });
      await tx.staffProfile.create({
        data: {
          userId: user.id,
          branchId: body.branchId,
          employeeId: `STAFF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          title: body.title,
        },
      });
      await tx.userRole.create({
        data: { userId: user.id, roleId: role.id, branchId: body.branchId },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: session.sub,
          action: 'ADMIN_CREATE_STAFF',
          entityType: 'User',
          entityId: user.id,
          details: { roleName: body.roleName, title: body.title },
        },
      });
      return user;
    });

    return ok({ id: created.id, fullName: created.fullName, phone: created.phone }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
