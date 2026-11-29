import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/config/db';

async function seed() {
  console.log('[SEED] Checking initial administrator account...');

  const rawEmail = process.env.ADMIN_EMAIL;
  const initialPassword = process.env.ADMIN_INITIAL_PASSWORD;
  if (!rawEmail || !initialPassword || initialPassword.length < 8) {
    console.error('[SEED ERROR] ADMIN_EMAIL and ADMIN_INITIAL_PASSWORD (min 8 chars) must be set in the environment.');
    process.exit(1);
  }

  const adminEmail = rawEmail.trim().toLowerCase();

  // Check if target administrator already exists to avoid resetting credentials on restart
  const existingByEmail = await prisma.user.findUnique({
    where: { email: adminEmail },
  });

  const existingAnyAdmin = existingByEmail
    ? existingByEmail
    : await prisma.user.findFirst({ where: { role: 'ADMIN' } });

  const isPlaceholderOnlyAdmin =
    !existingByEmail &&
    existingAnyAdmin?.email === 'your-admin@example.com' &&
    adminEmail !== 'your-admin@example.com';

  const allowAdditionalAdmin = process.env.SEED_ALLOW_ADDITIONAL_ADMIN === 'true';

  if (existingByEmail) {
    console.log(
      `[SEED] Administrator ${existingByEmail.email} already exists. Preserving existing credentials.`
    );
  } else if (existingAnyAdmin && !isPlaceholderOnlyAdmin && !allowAdditionalAdmin) {
    console.log(
      `[SEED] Administrator already exists (${existingAnyAdmin.email}, role: ${existingAnyAdmin.role}). Preserving existing credentials.`
    );
  } else {
    if (isPlaceholderOnlyAdmin) {
      console.log(
        `[SEED] Existing placeholder admin (${existingAnyAdmin!.email}) preserved; creating configured admin: ${adminEmail}`
      );
    } else {
      console.log(`[SEED] Seeding initial administrator account: ${adminEmail}`);
    }

    const saltRounds = 12;
    const passwordHash = await bcrypt.hash(initialPassword, saltRounds);

    const adminUser = await prisma.user.create({
      data: {
        fullName: 'System Administrator',
        email: adminEmail,
        passwordHash,
        role: 'ADMIN',
        status: 'ACTIVE',
        mustChangePassword: true, // Required to change password on first login
      },
    });

    // Create Audit Log record
    await prisma.auditLog.create({
      data: {
        actorUserId: adminUser.id,
        action: 'ADMIN_SEEDED',
        targetUserId: adminUser.id,
        metadata: {
          email: adminEmail,
          role: 'ADMIN',
          mustChangePassword: true,
        },
        ipAddress: '127.0.0.1',
      },
    });

    console.log(`[SEED] Initial administrator created successfully with ID: ${adminUser.id}`);
  }

  console.log('[SEED] Database seeding complete.');
}

seed()
  .catch((e) => {
    console.error('[SEED ERROR]', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
