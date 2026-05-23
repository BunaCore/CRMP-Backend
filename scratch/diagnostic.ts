import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../src/db/schema';
import 'dotenv/config';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema });

async function run() {
  console.log("=== DIAGNOSING seed-pg-student@crmp.edu ===");
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, 'seed-pg-student@crmp.edu'));

  if (!user) {
    console.log("User not found!");
    pool.end();
    return;
  }

  console.log(`User ID: ${user.id}`);

  const userRolesList = await db
    .select({
      roleId: schema.userRoles.roleId,
      roleName: schema.roles.name,
    })
    .from(schema.userRoles)
    .leftJoin(schema.roles, eq(schema.userRoles.roleId, schema.roles.id))
    .where(eq(schema.userRoles.userId, user.id));

  console.log("User Roles:", userRolesList);

  const roleIds = userRolesList.map((ur) => ur.roleId).filter(Boolean) as string[];
  if (roleIds.length > 0) {
    const rolePerms = await db
      .select({
        roleId: schema.rolePermissions.roleId,
        permissionId: schema.rolePermissions.permissionId,
        permissionKey: schema.permissions.key,
      })
      .from(schema.rolePermissions)
      .leftJoin(schema.permissions, eq(schema.rolePermissions.permissionId, schema.permissions.id))
      .where(inArray(schema.rolePermissions.roleId, roleIds));
    console.log("Granted Permissions:", rolePerms);
  } else {
    console.log("No roles assigned in userRoles table!");
  }

  pool.end();
}

run().catch(console.error);
