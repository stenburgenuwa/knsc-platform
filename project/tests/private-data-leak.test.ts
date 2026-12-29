import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../lib/jwt';
import { resetTestDb } from './db-helpers';
import { getPublicClub, getPublicClubs, getClubsRegister, getPublicPlayer, calculateAge } from '../lib/public-data';
import { GET as getFixtures } from '../app/api/fixtures/route';
import { GET as getFixture } from '../app/api/fixtures/[id]/route';
import { GET as getEvents, POST as postEvent } from '../app/api/fixtures/[id]/events/route';
import { POST as assignReferee } from '../app/api/fixtures/[id]/assign/route';
import { GET as getClubs } from '../app/api/clubs/route';
import { GET as getClub } from '../app/api/clubs/[id]/route';
import { GET as getPlayers } from '../app/api/players/route';
import { GET as getPlayer } from '../app/api/players/[id]/route';
import { GET as getResults } from '../app/api/results/route';
import { GET as getStandings } from '../app/api/standings/route';
import { GET as getStatistics } from '../app/api/statistics/route';
import { POST as openCase } from '../app/api/disciplinary/route';
import { PATCH as updateCase } from '../app/api/disciplinary/[id]/route';

/*
  Every endpoint that answers without a login is called here against records
  whose private fields hold recognisable marker values. The assertion is on the
  raw response text, so it fails however deeply a leaked field is nested.
*/
const SECRET = {
  passwordHash: 'MARKER-PASSWORD-HASH',
  idNumber: 'MARKER-ID-NUMBER',
  managerEmail: 'marker-manager@example.test',
  refereeEmail: 'marker-referee@example.test',
  clubEmail: 'marker-club@example.test',
  clubPhone: 'MARKER-CLUB-PHONE',
  reportNotes: 'MARKER-REPORT-NOTES',
};
const DATE_OF_BIRTH = '1999-03-17';

function req(path: string, opts: { token?: string; method?: string; body?: unknown } = {}) {
  return new NextRequest(`http://localhost${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
}

let ids: { home: string; away: string; player: string; upcoming: string; completed: string; referee: string };

beforeAll(async () => {
  await resetTestDb();
  const [home, away] = await Promise.all(
    ['Malindi United', 'Mtwapa FC'].map((name) =>
      prisma.club.create({ data: { name, email: SECRET.clubEmail, phone: SECRET.clubPhone } })
    )
  );
  const player = await prisma.player.create({
    data: {
      clubId: home.id, firstName: 'Brian', lastName: 'Kazungu', idNumber: SECRET.idNumber,
      dateOfBirth: new Date(DATE_OF_BIRTH), goals: 3, approved: true,
    },
  });
  await prisma.user.create({
    data: { email: SECRET.managerEmail, passwordHash: SECRET.passwordHash, firstName: 'Mary', lastName: 'Manager', role: 'TEAM_MANAGER', clubId: home.id },
  });
  const referee = await prisma.user.create({
    data: { email: SECRET.refereeEmail, passwordHash: SECRET.passwordHash, firstName: 'Rashid', lastName: 'Referee', role: 'REFEREE' },
  });
  const teams = { homeClubId: home.id, awayClubId: away.id };
  const upcoming = await prisma.fixture.create({ data: { ...teams, fixtureDate: new Date(Date.now() + 86400000) } });
  const completed = await prisma.fixture.create({
    data: {
      ...teams, fixtureDate: new Date(Date.now() - 86400000), status: 'COMPLETED', homeScore: 1, awayScore: 0,
      reportStatus: 'SUBMITTED', reportSubmittedAt: new Date(), reportNotes: SECRET.reportNotes,
    },
  });
  for (const fixtureId of [upcoming.id, completed.id]) {
    await prisma.refereeAssignment.create({ data: { fixtureId, refereeId: referee.id } });
  }
  await prisma.matchEvent.create({ data: { fixtureId: completed.id, playerId: player.id, type: 'GOAL', minute: 12 } });
  ids = { home: home.id, away: away.id, player: player.id, upcoming: upcoming.id, completed: completed.id, referee: referee.id };
});

afterAll(async () => {
  await resetTestDb();
  await prisma.$disconnect();
});

describe('endpoints that need no login never return private data', () => {
  const endpoints: [string, () => Promise<Response>, string][] = [
    ['GET /fixtures', () => getFixtures(req('/api/fixtures?status=all')), 'Rashid'],
    ['GET /fixtures/:id', () => getFixture(req('/x'), { params: { id: ids.completed } }), 'Kazungu'],
    ['GET /fixtures/:id/events', () => getEvents(req('/x'), { params: { id: ids.completed } }), 'Kazungu'],
    ['GET /clubs', () => getClubs(req('/api/clubs')), 'Malindi United'],
    ['GET /clubs/:id', () => getClub(req('/x'), { params: { id: ids.home } }), 'Kazungu'],
    ['GET /players', () => getPlayers(req('/api/players')), 'Kazungu'],
    ['GET /players/:id', () => getPlayer(req('/x'), { params: { id: ids.player } }), 'Kazungu'],
    ['GET /results', () => getResults(req('/api/results')), 'Malindi United'],
    ['GET /standings', () => getStandings(), 'Kazungu'],
    ['GET /statistics', () => getStatistics(), 'Kazungu'],
  ];

  it.each(endpoints)('%s', async (_name, call, expectedPublicText) => {
    const res = await call();
    const text = await res.text();

    expect(res.status).toBe(200);
    // Proves the endpoint returned the seeded record, not an empty list.
    expect(text).toContain(expectedPublicText);
    for (const secret of [...Object.values(SECRET), DATE_OF_BIRTH]) expect(text).not.toContain(secret);
    for (const field of ['passwordHash', 'idNumber', 'failedLoginAttempts', 'lockedUntil', 'rejectionReason']) {
      expect(text).not.toContain(`"${field}"`);
    }
  });

  it('public page data carries no manager email, ID number or date of birth', async () => {
    const text = JSON.stringify(
      await Promise.all([getPublicClub(ids.home), getPublicClubs(), getClubsRegister(), getPublicPlayer(ids.player)])
    );
    expect(text).toContain('Mary');
    for (const secret of [...Object.values(SECRET), DATE_OF_BIRTH, '"dateOfBirth"']) expect(text).not.toContain(secret);
  });
});

describe('public player page', () => {
  it('still gets the age, worked out from the date it no longer receives', async () => {
    const player = await getPublicPlayer(ids.player);
    expect(player?.age).toBe(calculateAge(DATE_OF_BIRTH));
    expect(player).not.toHaveProperty('dateOfBirth');
  });
});

describe('signed-in staff get what they need and no more', () => {
  const token = (role: string, extra: { sub?: string; clubId?: string } = {}) =>
    signAccessToken({ sub: 'staff', email: 'staff@example.test', role, ...extra });

  it.each(['PLATFORM_OWNER', 'LEAGUE_MANAGER', 'REFEREE_MANAGER'])('%s still sees report details on the fixture list', async (role) => {
    const text = await (await getFixtures(req('/api/fixtures?status=all', { token: token(role) }))).text();
    expect(text).toContain(SECRET.reportNotes);
    expect(text).toContain('"reportStatus":"SUBMITTED"');
    expect(text).not.toContain(SECRET.passwordHash);
  });

  it('a Team Manager sees ID numbers for their own club only', async () => {
    const own = token('TEAM_MANAGER', { clubId: ids.home });
    const other = token('TEAM_MANAGER', { clubId: ids.away });
    const params = { params: { id: ids.player } };

    expect(await (await getPlayer(req('/x', { token: own }), params)).text()).toContain(SECRET.idNumber);
    expect(await (await getPlayer(req('/x', { token: other }), params)).text()).not.toContain(SECRET.idNumber);
    expect(await (await getPlayers(req(`/api/players?clubId=${ids.home}`, { token: own }))).text()).toContain(SECRET.idNumber);
    expect(await (await getPlayers(req(`/api/players?clubId=${ids.home}`, { token: other }))).text()).not.toContain(SECRET.idNumber);
  });

  it('assigning a referee does not return their password hash', async () => {
    const res = await assignReferee(
      req('/x', { method: 'POST', token: token('REFEREE_MANAGER'), body: { refereeId: ids.referee } }),
      { params: { id: ids.upcoming } }
    );
    const text = await res.text();
    expect(res.status).toBe(201);
    expect(text).toContain('Rashid');
    expect(text).not.toContain(SECRET.passwordHash);
  });

  it('a referee recording an event is not sent the player’s ID number', async () => {
    const res = await postEvent(
      req('/x', { method: 'POST', token: token('REFEREE', { sub: ids.referee }), body: { playerId: ids.player, type: 'GOAL', minute: 5 } }),
      { params: { id: ids.upcoming } }
    );
    const text = await res.text();
    expect(res.status).toBe(201);
    expect(text).toContain('Kazungu');
    expect(text).not.toContain(SECRET.idNumber);
  });

  it('disciplinary cases do not carry the player’s ID number', async () => {
    const lm = token('LEAGUE_MANAGER');
    const created = await openCase(req('/x', { method: 'POST', token: lm, body: { playerId: ids.player, reason: 'Dissent' } }));
    const createdText = await created.text();
    expect(created.status).toBe(201);
    expect(createdText).not.toContain(SECRET.idNumber);

    const updated = await updateCase(req('/x', { method: 'PATCH', token: lm, body: { status: 'RESOLVED' } }), {
      params: { id: JSON.parse(createdText).data.id },
    });
    expect(updated.status).toBe(200);
    expect(await updated.text()).not.toContain(SECRET.idNumber);
  });
});
