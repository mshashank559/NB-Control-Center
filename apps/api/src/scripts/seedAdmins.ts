import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;
}

interface SeedAdminSpec {
  name: string;
  email: string;
}

const INITIAL_ADMINS: SeedAdminSpec[] = [
  { name: 'Shashank (Process Analyst)', email: 'shashank.m@netbounceplacement.com' },
  { name: 'Aditi (Process Analyst)', email: 'aditi.m@netbounceplacement.com' },
  { name: 'Sneha (Process Analyst)', email: 'sneha.a@netbounceplacement.com' },
  { name: 'Man Patel', email: 'man@netbounceplacement.com' },
];

function generateTemporaryPassword(): string {
  return `Nb#${randomBytes(6).toString('base64url')}9!`;
}

async function run(): Promise<void> {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in apps/api/.env');
  }

  const configuredPassword = process.env.INITIAL_ADMIN_PASSWORD?.trim();
  if (configuredPassword && configuredPassword.length < 10) {
    throw new Error('INITIAL_ADMIN_PASSWORD must be at least 10 characters long');
  }
  const forceResetPassword = process.env.FORCE_RESET_PASSWORDS === 'true';
  const generatedSharedPassword = configuredPassword ?? generateTemporaryPassword();

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: listed, error: listErr } = await client.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (listErr) {
    throw new Error(`Failed to list Supabase Auth users: ${listErr.message}`);
  }

  const authByEmail = new Map(
    (listed?.users ?? [])
      .filter((u) => Boolean(u.email))
      .map((u) => [u.email!.toLowerCase(), u])
  );

  let createdAuthCount = 0;

  for (const spec of INITIAL_ADMINS) {
    const email = spec.email.toLowerCase();
    let authUser = authByEmail.get(email);

    if (!authUser) {
      const { data: created, error: createErr } = await client.auth.admin.createUser({
        email,
        password: generatedSharedPassword,
        email_confirm: true,
        user_metadata: { name: spec.name },
      });
      if (createErr || !created.user) {
        throw new Error(`Failed to create Auth user "${email}": ${createErr?.message ?? 'unknown'}`);
      }
      authUser = created.user;
      createdAuthCount += 1;
      console.log(`[AUTH CREATED] ${spec.name} <${email}>`);
    } else {
      if (forceResetPassword && configuredPassword) {
        const { error: updErr } = await client.auth.admin.updateUserById(authUser.id, {
          password: configuredPassword,
          email_confirm: true,
          user_metadata: { name: spec.name },
        });
        if (updErr) {
          throw new Error(`Failed to reset password for "${email}": ${updErr.message}`);
        }
        console.log(`[AUTH UPDATED] ${spec.name} <${email}>`);
      } else {
        console.log(`[AUTH EXISTS]  ${spec.name} <${email}>`);
      }
    }

    const { data: existingAdmin, error: selErr } = await client
      .from('admin_users')
      .select('id, auth_user_id, email, name')
      .eq('email', email)
      .maybeSingle();

    if (selErr) {
      throw new Error(`Failed querying admin_users for "${email}": ${selErr.message}`);
    }

    if (!existingAdmin) {
      const { error: insErr } = await client.from('admin_users').insert({
        auth_user_id: authUser.id,
        name: spec.name,
        email,
        role: 'CONTROL_ADMIN',
        is_active: true,
      });
      if (insErr) {
        throw new Error(`Failed inserting admin_users row for "${email}": ${insErr.message}`);
      }
      console.log(`[DB LINKED]    ${email}`);
    } else if (existingAdmin.auth_user_id !== authUser.id) {
      const { error: linkErr } = await client
        .from('admin_users')
        .update({ auth_user_id: authUser.id, name: spec.name, is_active: true })
        .eq('id', existingAdmin.id);
      if (linkErr) {
        throw new Error(`Failed relinking admin_users row for "${email}": ${linkErr.message}`);
      }
      console.log(`[DB RELINKED]  ${email}`);
    } else {
      console.log(`[DB EXISTS]    ${email}`);
    }
  }

  if (createdAuthCount > 0 && !configuredPassword) {
    console.log('');
    console.log('================================================================');
    console.log('Temporary initial password for newly created administrators:');
    console.log(`  ${generatedSharedPassword}`);
    console.log('Change it after logging in via User Management -> Edit ID / Pass.');
    console.log('================================================================');
  }
}

run().catch((err) => {
  console.error('Admin seed failed:', err);
  process.exit(1);
});
