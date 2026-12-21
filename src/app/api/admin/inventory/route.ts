import { z } from 'zod';
import { prisma, InventoryMovementType } from '@/db';
import { inventoryItemSchema } from '@/lib/validation';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

const adjustInventorySchema = z.object({
  itemId: z.string().cuid(),
  deltaQty: z.number().finite().refine((v) => v !== 0, 'deltaQty cannot be zero'),
  type: z.enum(['PURCHASE_IN', 'USAGE_OUT', 'ADJUSTMENT']),
  notes: z.string().trim().max(500).optional(),
});

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.INVENTORY_MANAGE, req);
    const items = await prisma.inventoryItem.findMany({
      include: { movements: { orderBy: { createdAt: 'desc' }, take: 5 } },
      orderBy: { name: 'asc' },
    });
    return ok(items);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.INVENTORY_MANAGE, req);
    const body = await req.json();
    const input = inventoryItemSchema.parse(body);

    const item = await prisma.$transaction(async (tx) => {
      const created = await tx.inventoryItem.create({ data: input });
      if (input.quantity > 0) {
        await tx.inventoryMovement.create({
          data: {
            itemId: created.id,
            type: 'PURCHASE_IN',
            deltaQty: input.quantity,
            notes: 'Initial inventory balance',
            actorId: session.sub,
          },
        });
      }
      return created;
    });
    return ok(item, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.INVENTORY_MANAGE, req);
    const body = adjustInventorySchema.parse(await req.json());

    const updated = await prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.update({
        where: { id: body.itemId },
        data: { quantity: { increment: body.deltaQty } },
      });
      await tx.inventoryMovement.create({
        data: {
          itemId: item.id,
          type: body.type as InventoryMovementType,
          deltaQty: body.deltaQty,
          notes: body.notes || null,
          actorId: session.sub,
        },
      });
      return item;
    });
    return ok(updated);
  } catch (err) {
    return handleApiError(err);
  }
}
