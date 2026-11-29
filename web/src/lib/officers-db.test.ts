/**
 * The rules about who has access, in a real Postgres.
 *
 * These are the rules the app must not be able to get around, and the ones two requests
 * at once could break, so a stub proves nothing. Runs when TEST_DATABASE_URL names a
 * THROWAWAY server: it creates and drops its own database. GitHub sets it; to run it
 * here see "Tests" in RUNBOOK.md.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const URL_ = process.env.TEST_DATABASE_URL
const ROOT = join(import.meta.dirname, '../../..')
const MIGRATIONS = join(ROOT, 'supabase/migrations')
const NAME = `officers_${process.pid}`

const connect = async (database: string) => {
  const url = new URL(URL_!)
  // A production address must never get this far.
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Local servers only.')
  url.pathname = `/${database}`
  const client = new Client({ connectionString: url.href })
  await client.connect()
  return client
}

describe.skipIf(!URL_)('officer access, in Postgres', () => {
  let db: Client
  let other: Client
  let ada: string, grace: string, mary: string

  beforeAll(async () => {
    const admin = await connect('postgres')
    await admin.query(`drop database if exists ${NAME} with (force)`)
    await admin.query(`create database ${NAME}`)
    await admin.end()
    db = await connect(NAME)
    await db.query(readFileSync(join(ROOT, 'test/sql/supabase-stub.sql'), 'utf8'))
    for (const file of readdirSync(MIGRATIONS).sort()) {
      // Data for one season, and it refuses to run where that season does not exist.
      if (file.includes('season_scoring')) continue
      await db.query(readFileSync(join(MIGRATIONS, file), 'utf8'))
    }
    other = await connect(NAME)
  }, 60_000)

  afterAll(async () => {
    await db?.end()
    await other?.end()
    const admin = await connect('postgres')
    await admin.query(`drop database if exists ${NAME} with (force)`)
    await admin.end()
  })

  const account = async (email: string, confirmed = true) => {
    const { rows } = await db.query(
      'insert into auth.users (email, email_confirmed_at) values ($1, $2) returning id',
      [email, confirmed ? new Date() : null]
    )
    return rows[0].id as string
  }
  const officer = async (email: string, role: string) => {
    const id = await account(email)
    await db.query('insert into app_users (user_id, role) values ($1, $2)', [id, role])
    return id
  }
  const roles = async () =>
    Object.fromEntries(
      (await db.query('select email, role from list_officers()')).rows.map((r) => [
        (r.email as string).split('@')[0],
        r.role,
      ])
    )
  const changes = async () =>
    (await db.query('select * from app_user_changes order by id')).rows
  /** Every call the app makes is made as this role. */
  const asApp = async (client: Client, sql: string, params: unknown[] = []) => {
    await client.query('set role service_role')
    try {
      return await client.query(sql, params)
    } finally {
      await client.query('reset role')
    }
  }
  const remove = (actor: string, user: string, client = db) =>
    asApp(client, 'select remove_officer($1, $2)', [actor, user])
  const setRole = (actor: string, user: string, role: string, client = db) =>
    asApp(client, 'select change_officer_role($1, $2, $3)', [actor, user, role])
  const invite = (actor: string, email: string, id: string, reason = 'Race secretary') =>
    asApp(db, 'select invite_officer($1, $2, $3, $4, $5)', [actor, email, 'processor', reason, id])
  const claim = async (user: string) =>
    (await asApp(db, 'select claim_officer_invite($1, null) as role', [user])).rows[0].role

  beforeEach(async () => {
    await db.query(
      'truncate app_users, app_user_invites, app_user_changes, messages, auth.users, people cascade'
    )
    ada = await officer('ada@example.com', 'admin')
    grace = await officer('grace@example.com', 'admin')
    mary = await officer('mary@example.com', 'processor')
    await db.query('truncate app_user_changes')
  })

  describe('yourself and the last admin', () => {
    it('refuses to remove or demote yourself', async () => {
      await expect(remove(ada, ada)).rejects.toThrow('your own access')
      await expect(setRole(ada, ada, 'processor')).rejects.toThrow('your own role')
      expect(await roles()).toEqual({ ada: 'admin', grace: 'admin', mary: 'processor' })
    })

    it('refuses anyone who is not an admin, or no longer is', async () => {
      await expect(remove(mary, grace)).rejects.toThrow('admin access')
      await expect(remove(randomUUID(), grace)).rejects.toThrow('admin access')
      await remove(ada, grace)
      await expect(remove(grace, mary)).rejects.toThrow('admin access')
    })

    it('protects the last admin from direct SQL too', async () => {
      await remove(ada, grace)
      await expect(db.query('delete from app_users where user_id = $1', [ada])).rejects.toThrow('last admin')
      await expect(
        db.query("update app_users set role = 'processor' where user_id = $1", [ada])
      ).rejects.toThrow('last admin')
      await expect(db.query('delete from auth.users where id = $1', [ada])).rejects.toThrow('last admin')
    })

    it('refuses one statement that would take every admin', async () => {
      await expect(db.query('delete from app_users')).rejects.toThrow('last admin')
      await expect(db.query("update app_users set role = 'processor'")).rejects.toThrow('last admin')
    })

    /** Both start; the first commits only once the second is waiting on it. */
    const race = async (
      first: (c: Client) => Promise<unknown>,
      second: (c: Client) => Promise<unknown>
    ) => {
      await db.query('begin')
      await first(db)
      const waiting = second(other).then(
        () => 'succeeded',
        (e: Error) => e.message
      )
      await new Promise((r) => setTimeout(r, 150))
      await db.query('commit')
      return waiting
    }

    it('lets only one of two admins removing each other succeed', async () => {
      const outcome = await race(
        (c) => remove(ada, grace, c),
        (c) => remove(grace, ada, c)
      )
      expect(outcome).toContain('admin access')
      expect(await roles()).toEqual({ ada: 'admin', mary: 'processor' })
    })

    it('lets only one of two admins demoting each other succeed', async () => {
      const outcome = await race(
        (c) => setRole(ada, grace, 'processor', c),
        (c) => setRole(grace, ada, 'processor', c)
      )
      expect(outcome).toContain('admin access')
      expect((await roles()).ada).toBe('admin')
    })

    it('keeps one admin when two direct deletes race', async () => {
      const del = (id: string) => (c: Client) => c.query('delete from app_users where user_id = $1', [id])
      expect(await race(del(ada), del(grace))).toContain('last admin')
      expect((await roles()).grace).toBe('admin')
    })
  })

  describe('the app cannot go around the functions', () => {
    it.each([
      ["update app_users set role = 'admin'"],
      ['delete from app_users'],
      ["insert into app_users (user_id, role) values (gen_random_uuid(), 'admin')"],
      ["insert into app_user_invites (email, role) values ('x@example.com', 'admin')"],
      ['update app_user_invites set claimed_at = null'],
      ['delete from app_user_changes'],
      ["update app_user_changes set actor_label = 'x'"],
      ['truncate app_users'],
      ['select officers_begin(gen_random_uuid())'],
    ])('%s', async (sql) => {
      await expect(asApp(db, sql)).rejects.toThrow('permission denied')
    })

    it('still lets an officer change their contact number', async () => {
      await asApp(db, "update app_users set contact_phone = '+15305550101' where user_id = $1", [mary])
    })

    it.each(['anon', 'authenticated'])('%s can call none of them', async (role) => {
      await db.query(`set role ${role}`)
      try {
        for (const call of ['list_officers()', `remove_officer('${ada}', '${grace}')`, `claim_officer_invite('${ada}', null)`]) {
          await expect(db.query(`select ${call}`)).rejects.toThrow('permission denied')
        }
      } finally {
        await db.query('reset role')
      }
    })
  })

  describe('removing access', () => {
    it('leaves the send log naming them, and the account in place', async () => {
      const { rows } = await db.query(
        "insert into messages (body, created_by, sent_by) values ('Course moved', $1, 'Mary Example') returning id",
        [mary]
      )
      await remove(ada, mary)
      const log = await db.query('select created_by, sent_by from messages where id = $1', [rows[0].id])
      expect(log.rows[0]).toEqual({ created_by: mary, sent_by: 'Mary Example' })
      expect((await db.query('select 1 from auth.users where id = $1', [mary])).rowCount).toBe(1)
    })

    it('cancels an invitation still open for their address', async () => {
      await db.query("insert into app_user_invites (email, role) values ('mary@example.com', 'admin')")
      await remove(ada, mary)
      expect(await claim(mary)).toBeNull()
    })

    it('lets them be invited again', async () => {
      await remove(ada, mary)
      await invite(ada, 'mary@example.com', mary)
      expect(await claim(mary)).toBe('processor')
      await remove(ada, mary)
      await invite(ada, 'mary@example.com', mary)
      expect(await claim(mary)).toBe('processor')
    })
  })

  describe('invitations', () => {
    let guest: string
    beforeEach(async () => {
      guest = await account('guest@example.com')
    })

    it('records who invited them and why', async () => {
      await invite(ada, 'Guest@Example.com', guest)
      const { rows } = await db.query('select * from app_user_invites')
      expect(rows[0]).toMatchObject({
        email: 'guest@example.com', role: 'processor', invited_by: ada, note: 'Race secretary', account_id: guest,
      })
    })

    it('needs a reason, a matching account, and nobody already in', async () => {
      await expect(invite(ada, 'guest@example.com', guest, '  ')).rejects.toThrow('why')
      await expect(invite(ada, 'else@example.com', guest)).rejects.toThrow('does not match')
      await expect(invite(ada, 'mary@example.com', mary)).rejects.toThrow('already have access')
      await expect(invite(mary, 'guest@example.com', guest)).rejects.toThrow('admin access')
    })

    it('is refused once it is 7 days old', async () => {
      await invite(ada, 'guest@example.com', guest)
      await db.query("update app_user_invites set created_at = now() - interval '7 days'")
      expect(await claim(guest)).toBeNull()
      await db.query("update app_user_invites set created_at = now() - interval '6 days 23 hours'")
      expect(await claim(guest)).toBe('processor')
    })

    it('cannot be claimed by another account, even at the same address', async () => {
      await invite(ada, 'guest@example.com', guest)
      await db.query('delete from auth.users where id = $1', [guest])
      expect(await claim(await account('guest@example.com'))).toBeNull()
    })

    it('cannot be claimed before the address is confirmed', async () => {
      const stranger = await account('early@example.com', false)
      await db.query("insert into app_user_invites (email, role) values ('early@example.com', 'processor')")
      expect(await claim(stranger)).toBeNull()
    })

    it('answers the same to two requests arriving together', async () => {
      await invite(ada, 'guest@example.com', guest)
      expect(await claim(guest)).toBe('processor')
      expect(await claim(guest)).toBe('processor')
    })

    it('can be for race day messaging, which is never enough to be an admin', async () => {
      await asApp(db, 'select invite_officer($1, $2, $3, $4, $5)', [ada, 'guest@example.com', 'race_day', 'Course official', guest])
      expect(await claim(guest)).toBe('race_day')
      await expect(remove(guest, mary)).rejects.toThrow('admin access')
      await remove(ada, grace)
      await expect(
        db.query("update app_users set role = 'race_day' where user_id = $1", [ada])
      ).rejects.toThrow('last admin')
    })

    it('never raises the role of somebody already in', async () => {
      await db.query("insert into app_user_invites (email, role) values ('mary@example.com', 'admin')")
      expect(await claim(mary)).toBe('processor')
    })

    it('can be revoked, and says which unused account to delete', async () => {
      await invite(ada, 'guest@example.com', guest)
      const { rows } = await asApp(db, 'select revoke_officer_invite($1, $2) as id', [ada, 'GUEST@example.com'])
      expect(rows[0].id).toBe(guest)
      expect(await claim(guest)).toBeNull()
      await expect(
        asApp(db, 'select revoke_officer_invite($1, $2)', [ada, 'guest@example.com'])
      ).rejects.toThrow('no longer open')
    })

    it('never says to delete an account somebody has used', async () => {
      await db.query('update auth.users set last_sign_in_at = now() where id = $1', [guest])
      await invite(ada, 'guest@example.com', guest)
      const { rows } = await asApp(db, 'select revoke_officer_invite($1, $2) as id', [ada, 'guest@example.com'])
      expect(rows[0].id).toBeNull()
    })
  })

  describe('a locked account', () => {
    beforeEach(() => db.query('update app_users set locked = true where user_id = $1', [ada]))

    it('cannot be changed or removed by another admin', async () => {
      for (const role of ['processor', 'race_day']) {
        await expect(setRole(grace, ada, role)).rejects.toThrow('locked')
      }
      await expect(remove(grace, ada)).rejects.toThrow('locked')
      expect((await roles()).ada).toBe('admin')
    })

    it.each([
      "update app_users set role = 'processor' where user_id = $1",
      "update app_users set role = 'processor', locked = false where user_id = $1",
      'update app_users set user_id = gen_random_uuid() where user_id = $1',
      'delete from app_users where user_id = $1',
      'delete from auth.users where id = $1',
    ])('holds against: %s', async (sql) => {
      await expect(db.query(sql, [ada])).rejects.toThrow('locked')
      expect((await roles()).ada).toBe('admin')
    })

    it('cannot be locked or unlocked by the app', async () => {
      await expect(asApp(db, 'update app_users set locked = false')).rejects.toThrow('permission denied')
      await expect(asApp(db, 'select user_id, locked from app_users')).resolves.toBeDefined()
    })

    it('can still act, set a contact number, and be unlocked by hand', async () => {
      await setRole(ada, mary, 'admin')
      await asApp(db, "update app_users set contact_phone = '+15305550101' where user_id = $1", [ada])
      await db.query('update app_users set locked = false where user_id = $1', [ada])
      await remove(grace, ada)
      expect((await roles()).ada).toBeUndefined()
    })

    it('leaves everyone else as they were', async () => {
      await setRole(ada, grace, 'processor')
      await remove(ada, grace)
      expect(await roles()).toEqual({ ada: 'admin', mary: 'processor' })
    })
  })

  // Not about officers: here because this file has the database.
  describe('the same message twice (migration 0042)', () => {
    const base = {
      body: 'Start delayed', category: 'race', purpose: 'Race day text', audience_kind: 'race',
      audience_label: 'Race', group_id: null, series: null, audience: { race_ids: 'r1' },
      bypassed_consent_gate: false, replies_monitored: false, reply_notice: 'No replies',
      reply_forward_to: null, reply_forward_person_id: null, status: 'sending', segments: 1, sent_by: 'Ada L',
    }
    const record = async (over: object = {}, client = db) =>
      (
        await asApp(client, 'select record_message($1, 10) as r', [JSON.stringify({ ...base, created_by: ada, ...over })])
      ).rows[0].r as { id: string; duplicate: boolean }
    const count = async () => Number((await db.query('select count(*) from messages')).rows[0].count)

    it('records everything it is given', async () => {
      const { id, duplicate } = await record()
      expect(duplicate).toBe(false)
      const { rows } = await db.query('select * from messages where id = $1', [id])
      expect(rows[0]).toMatchObject({ ...base, created_by: ada })
    })

    it('refuses a second, and names the first', async () => {
      const first = await record()
      expect(await record()).toEqual({ id: first.id, duplicate: true })
      expect(await count()).toBe(1)
    })

    it('waits for one being recorded at the same moment', async () => {
      await db.query('begin')
      const first = await record()
      let done = false
      const second = record({}, other).finally(() => (done = true))
      await new Promise((r) => setTimeout(r, 200))
      expect(done).toBe(false)
      await db.query('commit')
      expect(await second).toEqual({ id: first.id, duplicate: true })
      expect(await count()).toBe(1)
    })

    it.each([
      ['other races', { audience: { race_ids: 'r2' } }],
      ['no particular audience', { audience: null }],
      ['another kind', { audience_kind: 'all_eligible' }],
      ['a series', { series: 'Opener' }],
      ['other words', { body: 'Start at 10' }],
    ])('allows %s', async (_, over) => {
      await record()
      expect((await record(over)).duplicate).toBe(false)
    })

    it('treats no audience as the same audience', async () => {
      await record({ audience: null, audience_kind: 'all_eligible' })
      expect((await record({ audience: null, audience_kind: 'all_eligible' })).duplicate).toBe(true)
    })

    it('allows another sender, and the same one later', async () => {
      await record()
      expect((await record({ created_by: grace })).duplicate).toBe(false)
      await db.query("update messages set created_at = now() - interval '11 minutes'")
      expect((await record()).duplicate).toBe(false)
    })

    it('is the app’s alone', async () => {
      const { rows } = await db.query(
        "select has_function_privilege('anon', 'record_message(jsonb, int)', 'execute') as a, has_function_privilege('authenticated', 'record_message(jsonb, int)', 'execute') as b")
      expect(rows).toEqual([{ a: false, b: false }])
    })
  })

  describe('the record', () => {
    it('says who did what to whom, and outlives the account', async () => {
      const guest = await account('guest@example.com')
      await invite(ada, 'guest@example.com', guest)
      await claim(guest)
      await setRole(ada, guest, 'admin')
      await remove(grace, guest)
      await db.query('delete from auth.users where id = $1', [guest])
      const log = await changes()
      expect(log.map((c) => [c.action, c.actor_label, c.old_role, c.new_role])).toEqual([
        ['invited', 'ada@example.com', null, 'processor'],
        ['granted', 'ada@example.com', null, 'processor'],
        ['role_changed', 'ada@example.com', 'processor', 'admin'],
        ['removed', 'grace@example.com', 'admin', null],
      ])
      expect(new Set(log.map((c) => c.subject_label))).toEqual(new Set(['guest@example.com']))
      expect(log.every((c) => c.at instanceof Date)).toBe(true)
    })

    it('records a change made in the SQL editor', async () => {
      await db.query('delete from app_users where user_id = $1', [mary])
      expect((await changes())[0]).toMatchObject({ action: 'removed', actor_id: null, actor_label: 'Somebody outside the app' })
    })

    it('does not credit an earlier actor on the same connection', async () => {
      await setRole(ada, mary, 'admin')
      await db.query('delete from app_users where user_id = $1', [mary])
      expect((await changes())[1]).toMatchObject({ action: 'removed', actor_id: null })
    })

    it('ignores a role set to what it already was', async () => {
      await setRole(ada, mary, 'processor')
      expect(await changes()).toEqual([])
    })
  })
})
