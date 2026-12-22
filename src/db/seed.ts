import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  ROLES,
  type RoleName,
} from '../lib/shared.js';

const DEMO_CUSTOMER_PASSWORD = process.env.SEED_DEMO_CUSTOMER_PASSWORD || 'WashDemo!2026';
const DEMO_ADMIN_PASSWORD = process.env.SEED_DEMO_ADMIN_PASSWORD || 'AdminDemo!2026';

export async function seedDatabase(prisma: PrismaClient) {
  // 1. Permissions
  for (const code of Object.values(PERMISSIONS)) {
    const [mod] = code.split('.');
    await prisma.permission.upsert({
      where: { code },
      update: {},
      create: {
        code,
        module: mod,
        description: `Permission for ${code}`,
      },
    });
  }

  // 2. Roles & RolePermissions
  const roleDescriptions: Record<RoleName, { label: string; desc: string }> = {
    CUSTOMER: { label: 'Customer', desc: 'Self-service laundromat customer' },
    SUPER_ADMIN: { label: 'Super Admin', desc: 'Full platform access across all branches' },
    BRANCH_ADMIN: { label: 'Branch Admin', desc: 'Branch-level operational and financial control' },
    MANAGER: { label: 'Manager', desc: 'Operations, machines, and bookings manager' },
    OPERATOR: { label: 'Operator', desc: 'Floor operator for machine monitoring and commands' },
    MAINTENANCE_TECH: { label: 'Maintenance Technician', desc: 'Machine maintenance and hardware safety checks' },
    ACCOUNTANT: { label: 'Accountant', desc: 'Financial ledger, reconciliation, and expenses' },
    SUPPORT: { label: 'Customer Support', desc: 'Booking assistance and customer support' },
  };

  for (const roleName of Object.values(ROLES)) {
    const meta = roleDescriptions[roleName];
    const role = await prisma.role.upsert({
      where: { name: roleName },
      update: { label: meta.label, description: meta.desc },
      create: {
        name: roleName,
        label: meta.label,
        description: meta.desc,
        isSystem: true,
      },
    });

    const permCodes = DEFAULT_ROLE_PERMISSIONS[roleName] ?? [];
    for (const permCode of permCodes) {
      const perm = await prisma.permission.findUnique({ where: { code: permCode } });
      if (perm) {
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
    }
  }

  // 3. Financial Accounts (Double-Entry Chart of Accounts)
  const accounts = [
    { code: '1000', name: 'Cash & Gateway Settlement Asset', type: 'ASSET' as const },
    { code: '1010', name: 'bKash Merchant Receivable', type: 'ASSET' as const },
    { code: '1020', name: 'Nagad Merchant Receivable', type: 'ASSET' as const },
    { code: '1030', name: 'SSLCommerz Merchant Receivable', type: 'ASSET' as const },
    { code: '1090', name: 'Sandbox Test Receivable', type: 'ASSET' as const },
    { code: '2000', name: 'Customer Wallet Liability', type: 'LIABILITY' as const },
    { code: '4000', name: 'Washing Service Revenue', type: 'REVENUE' as const },
    { code: '5000', name: 'Refunds & Adjustments Contra', type: 'EXPENSE' as const },
    { code: '5100', name: 'Payment Gateway Fees', type: 'EXPENSE' as const },
    { code: '5200', name: 'Operating & Maintenance Expenses', type: 'EXPENSE' as const },
  ];

  for (const acc of accounts) {
    await prisma.financialAccount.upsert({
      where: { code: acc.code },
      update: { name: acc.name, type: acc.type },
      create: acc,
    });
  }

  // 4. Default Branch (Dhaka, Bangladesh)
  const branch = await prisma.branch.upsert({
    where: { code: 'DHK-01' },
    update: {},
    create: {
      code: 'DHK-01',
      name: 'WashFlow Dhanmondi Flagship',
      nameBn: 'ওয়াশফ্লো ধানমন্ডি ফ্ল্যাগশিপ',
      address: 'House 24, Road 9/A, Dhanmondi, Dhaka 1209',
      city: 'Dhaka',
      phone: '+8801700000001',
      timezone: 'Asia/Dhaka',
      currency: 'BDT',
      openHour: 7,
      closeHour: 23,
      isActive: true,
      isDefault: true,
    },
  });

  // 5. Configurable System Settings & Booking Policies
  await prisma.systemSetting.upsert({
    where: { branchId_key: { branchId: branch.id, key: 'BOOKING_POLICY' } },
    update: {},
    create: {
      branchId: branch.id,
      key: 'BOOKING_POLICY',
      valueJson: {
        holdDurationSeconds: 180,
        fullRefundCutoffMinutes: 60,
        partialRefundCutoffMinutes: 15,
        partialRefundPercent: 50,
        noShowGraceMinutes: 10,
        maxActiveBookingsPerUser: 3,
        waitlistOfferExpiryMinutes: 10,
        ackTimeoutSeconds: 20,
        offlineThresholdSeconds: 30,
      },
    },
  });

  await prisma.systemSetting.upsert({
    where: { branchId_key: { branchId: branch.id, key: 'LOYALTY_CONFIG' } },
    update: {},
    create: {
      branchId: branch.id,
      key: 'LOYALTY_CONFIG',
      valueJson: {
        enabled: true,
        pointsPer100Bdt: 10,
        pointValueBdt: 1,
      },
    },
  });

  // 6. Demo Washing Machines (5 machines, 1-5 initial capacity) with ESP32 devices
  const machineSeeds = [
    {
      machineCode: 'MACHINE_01',
      name: 'Smart Washer 01 (Front Load 8kg)',
      nameBn: 'স্মার্ট ওয়াশার ০১ (৮ কেজি)',
      modelName: 'LG Commercial Giant-C 8kg',
      capacityKg: 8.0,
      deviceId: 'ESP32_DHK01_M01',
      mqttUsername: 'device_dhk01_m01',
      qrSlug: 'dhk01-machine-01',
      isOnline: true,
      operationalState: 'AVAILABLE' as const,
    },
    {
      machineCode: 'MACHINE_02',
      name: 'Smart Washer 02 (Front Load 8kg)',
      nameBn: 'স্মার্ট ওয়াশার ০২ (৮ কেজি)',
      modelName: 'LG Commercial Giant-C 8kg',
      capacityKg: 8.0,
      deviceId: 'ESP32_DHK01_M02',
      mqttUsername: 'device_dhk01_m02',
      qrSlug: 'dhk01-machine-02',
      isOnline: true,
      operationalState: 'AVAILABLE' as const,
    },
    {
      machineCode: 'MACHINE_03',
      name: 'Smart Washer 03 (Heavy Duty 10kg)',
      nameBn: 'স্মার্ট ওয়াশার ০৩ (১০ কেজি হেভি)',
      modelName: 'SpeedQueen Quantum 10kg',
      capacityKg: 10.0,
      deviceId: 'ESP32_DHK01_M03',
      mqttUsername: 'device_dhk01_m03',
      qrSlug: 'dhk01-machine-03',
      isOnline: true,
      operationalState: 'AVAILABLE' as const,
    },
    {
      machineCode: 'MACHINE_04',
      name: 'Smart Washer 04 (Heavy Duty 10kg)',
      nameBn: 'স্মার্ট ওয়াশার ০৪ (১০ কেজি হেভি)',
      modelName: 'SpeedQueen Quantum 10kg',
      capacityKg: 10.0,
      deviceId: 'ESP32_DHK01_M04',
      mqttUsername: 'device_dhk01_m04',
      qrSlug: 'dhk01-machine-04',
      isOnline: false,
      operationalState: 'OFFLINE' as const,
    },
    {
      machineCode: 'MACHINE_05',
      name: 'Smart Washer 05 (Express 7kg)',
      nameBn: 'স্মার্ট ওয়াশার ০৫ (৭ কেজি এক্সপ্রেস)',
      modelName: 'Samsung EcoBubble Commercial 7kg',
      capacityKg: 7.0,
      deviceId: 'ESP32_DHK01_M05',
      mqttUsername: 'device_dhk01_m05',
      qrSlug: 'dhk01-machine-05',
      isOnline: false,
      operationalState: 'MAINTENANCE_REQUIRED' as const,
    },
  ];

  const createdMachines = [];
  const defaultDevicePassHash = await bcrypt.hash('dev-sim-secret-change-in-prod', 10);

  for (const m of machineSeeds) {
    const machine = await prisma.machine.upsert({
      where: { machineCode: m.machineCode },
      update: {},
      create: {
        branchId: branch.id,
        machineCode: m.machineCode,
        name: m.name,
        nameBn: m.nameBn,
        modelName: m.modelName,
        capacityKg: m.capacityKg,
        operationalState: m.operationalState,
        isEnabled: m.operationalState !== 'MAINTENANCE_REQUIRED',
        qrSlug: m.qrSlug,
        isDemo: true,
      },
    });
    createdMachines.push(machine);

    await prisma.machineDevice.upsert({
      where: { machineId: machine.id },
      update: {},
      create: {
        machineId: machine.id,
        deviceId: m.deviceId,
        mqttUsername: m.mqttUsername,
        mqttPasswordHash: defaultDevicePassHash,
        firmwareVersion: '1.2.0-sim',
        isOnline: m.isOnline,
        isSimulated: true,
        lastHeartbeatAt: m.isOnline ? new Date() : null,
        reportedState: m.operationalState,
        relayActive: false,
        doorClosed: true,
      },
    });
  }

  // 7. Configurable Washing Cycles (30, 45, 60 min)
  const cycleSeeds = [
    {
      code: 'QUICK_30',
      name: 'Quick Wash (30 Min)',
      nameBn: 'কুইক ওয়াশ (৩০ মিনিট)',
      description: 'Ideal for lightly soiled everyday clothes up to 6kg.',
      descriptionBn: 'হালকা ময়লা দৈনন্দিন কাপড়ের জন্য আদর্শ (৩০ মিনিট)।',
      durationMinutes: 30,
      priceBdt: 120,
      sortOrder: 1,
    },
    {
      code: 'STANDARD_45',
      name: 'Standard Wash (45 Min)',
      nameBn: 'স্ট্যান্ডার্ড ওয়াশ (৪৫ মিনিট)',
      description: 'Balanced wash and rinse cycle for regular laundry loads.',
      descriptionBn: 'নিয়মিত কাপড় ধোয়ার জন্য আদর্শ ৪৫ মিনিটের সাইকেল।',
      durationMinutes: 45,
      priceBdt: 160,
      sortOrder: 2,
    },
    {
      code: 'HEAVY_60',
      name: 'Deep Heavy Wash (60 Min)',
      nameBn: 'হেভি ডিউটি ওয়াশ (৬০ মিনিট)',
      description: 'Extended deep clean for bedsheets, denim, and heavy cotton.',
      descriptionBn: 'চাদর, জিন্স এবং ভারী কাপড়ের জন্য ৬০ মিনিটের গভীর ওয়াশ।',
      durationMinutes: 60,
      priceBdt: 220,
      sortOrder: 3,
    },
  ];

  for (const c of cycleSeeds) {
    const cycle = await prisma.machineCycle.upsert({
      where: { branchId_code: { branchId: branch.id, code: c.code } },
      update: {},
      create: {
        branchId: branch.id,
        ...c,
      },
    });

    for (const machine of createdMachines) {
      await prisma.cycleMachineCompatibility.upsert({
        where: { cycleId_machineId: { cycleId: cycle.id, machineId: machine.id } },
        update: {},
        create: { cycleId: cycle.id, machineId: machine.id },
      });
    }
  }

  // 8. Demo Users (Clearly labelled demo accounts, credentials overridable via env)
  const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: ROLES.SUPER_ADMIN } });
  const customerRole = await prisma.role.findUniqueOrThrow({ where: { name: ROLES.CUSTOMER } });
  const techRole = await prisma.role.findUniqueOrThrow({ where: { name: ROLES.MAINTENANCE_TECH } });

  const adminHash = await bcrypt.hash(DEMO_ADMIN_PASSWORD, 10);
  const adminUser = await prisma.user.upsert({
    where: { phone: '+8801700000000' },
    update: {},
    create: {
      fullName: 'Demo Super Admin',
      phone: '+8801700000000',
      email: 'admin.demo@washflow.local',
      passwordHash: adminHash,
      phoneVerified: true,
      emailVerified: true,
      status: 'ACTIVE',
    },
  });

  await prisma.staffProfile.upsert({
    where: { userId: adminUser.id },
    update: {},
    create: {
      userId: adminUser.id,
      branchId: branch.id,
      employeeId: 'STAFF-DEMO-001',
      title: 'Super Administrator (Demo)',
      department: 'Operations',
    },
  });

  await prisma.userRole.upsert({
    where: {
      userId_roleId_branchId: { userId: adminUser.id, roleId: adminRole.id, branchId: branch.id },
    },
    update: {},
    create: { userId: adminUser.id, roleId: adminRole.id, branchId: branch.id },
  });

  const customerHash = await bcrypt.hash(DEMO_CUSTOMER_PASSWORD, 10);
  const customerUser = await prisma.user.upsert({
    where: { phone: '+8801711111111' },
    update: {},
    create: {
      fullName: 'Demo Customer (Tariq)',
      phone: '+8801711111111',
      email: 'customer.demo@washflow.local',
      passwordHash: customerHash,
      phoneVerified: true,
      emailVerified: true,
      status: 'ACTIVE',
    },
  });

  await prisma.customerProfile.upsert({
    where: { userId: customerUser.id },
    update: {},
    create: {
      userId: customerUser.id,
      customerCode: 'CUST-DEMO-001',
      location: 'Dhanmondi, Dhaka',
      isDemo: true,
    },
  });

  await prisma.userRole.upsert({
    where: {
      userId_roleId_branchId: { userId: customerUser.id, roleId: customerRole.id, branchId: branch.id },
    },
    update: {},
    create: { userId: customerUser.id, roleId: customerRole.id, branchId: branch.id },
  });

  await prisma.wallet.upsert({
    where: { userId: customerUser.id },
    update: {},
    create: {
      userId: customerUser.id,
      balanceBdt: 500.0,
    },
  });

  await prisma.loyaltyAccount.upsert({
    where: { userId: customerUser.id },
    update: {},
    create: {
      userId: customerUser.id,
      points: 50,
      lifetimePts: 50,
      tier: 'BRONZE',
    },
  });

  // Demo Maintenance Technician
  const techUser = await prisma.user.upsert({
    where: { phone: '+8801700000002' },
    update: {},
    create: {
      fullName: 'Demo Technician (Rafiq)',
      phone: '+8801700000002',
      email: 'tech.demo@washflow.local',
      passwordHash: adminHash,
      phoneVerified: true,
      status: 'ACTIVE',
    },
  });

  await prisma.staffProfile.upsert({
    where: { userId: techUser.id },
    update: {},
    create: {
      userId: techUser.id,
      branchId: branch.id,
      employeeId: 'STAFF-DEMO-002',
      title: 'Maintenance Technician (Demo)',
      department: 'Engineering',
    },
  });

  await prisma.userRole.upsert({
    where: {
      userId_roleId_branchId: { userId: techUser.id, roleId: techRole.id, branchId: branch.id },
    },
    update: {},
    create: { userId: techUser.id, roleId: techRole.id, branchId: branch.id },
  });

  // 9. Demo Inventory & Maintenance Ticket for Machine 05
  await prisma.inventoryItem.upsert({
    where: { sku: 'DET-LIQ-5L' },
    update: {},
    create: {
      branchId: branch.id,
      sku: 'DET-LIQ-5L',
      name: 'Low-Suds Commercial Liquid Detergent (5L)',
      category: 'DETERGENT',
      unit: 'Can',
      quantity: 12,
      reorderLevel: 4,
      unitCostBdt: 950,
    },
  });

  await prisma.inventoryItem.upsert({
    where: { sku: 'SPARE-SSR-25A' },
    update: {},
    create: {
      branchId: branch.id,
      sku: 'SPARE-SSR-25A',
      name: 'Opto-Isolated Interlock Relay Module',
      category: 'ELECTRICAL',
      unit: 'Unit',
      quantity: 3,
      reorderLevel: 2,
      unitCostBdt: 650,
    },
  });

  const existingTicket = await prisma.maintenanceTicket.findFirst({
    where: { machineId: createdMachines[4].id, status: 'OPEN' },
  });
  if (!existingTicket) {
    await prisma.maintenanceTicket.create({
      data: {
        branchId: branch.id,
        machineId: createdMachines[4].id,
        assignedStaffId: techUser.id,
        title: 'Scheduled Door Interlock & Contactor Safety Inspection',
        description: 'Demo maintenance ticket: verify door interlock continuity and E-stop loop before re-enabling.',
        priority: 'HIGH',
        type: 'SAFETY_INSPECTION',
        status: 'OPEN',
        scheduledFor: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
  }

  // 10. Demo Promo Coupon
  const existingPromo = await prisma.promotion.findFirst({ where: { name: 'Launch Welcome Offer' } });
  if (!existingPromo) {
    await prisma.promotion.create({
      data: {
        name: 'Launch Welcome Offer',
        description: '10% discount (up to ৳30) for Dhanmondi launch demo.',
        discountPercent: 10,
        maxDiscountBdt: 30,
        startsAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        endsAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        isActive: true,
        coupons: {
          create: {
            code: 'WASH10',
            usageLimit: 1000,
            isActive: true,
          },
        },
      },
    });
  }

  return {
    branchId: branch.id,
    machineCount: createdMachines.length,
    demoAdminPhone: '+8801700000000',
    demoCustomerPhone: '+8801711111111',
  };
}

// Allow running directly via `tsx src/seed.ts`
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('seed.ts');

if (isDirectRun) {
  const prisma = new PrismaClient();
  seedDatabase(prisma)
    .then((summary) => {
      console.log('[Seed] Completed:', summary);
      return prisma.$disconnect();
    })
    .catch((err) => {
      console.error('[Seed] Failed:', err);
      process.exit(1);
    });
}
