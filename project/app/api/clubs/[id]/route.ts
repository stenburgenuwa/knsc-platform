import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { CLUB_SELECT, PERSON_NAME_SELECT, PLAYER_SELECT } from '@/lib/api-selects';
import { requireAuth } from '@/lib/auth-guard';
import { deleteClubCascade } from '@/lib/cascade';
import { logAudit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = requireAuth(request, ['PLATFORM_OWNER']);
  if (!auth.ok) return auth.response;

  const club = await prisma.club.findUnique({ where: { id: params.id } });
  if (!club) {
    return NextResponse.json({ success: false, error: 'Club not found' }, { status: 404 });
  }

  try {
    await deleteClubCascade(prisma, params.id);
    await logAudit({ userId: auth.user.sub, action: 'CLUB_DELETED', module: 'clubs', targetId: params.id, detail: club.name });
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to delete club' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = requireAuth(request, ['PLATFORM_OWNER', 'LEAGUE_MANAGER']);
  if (!auth.ok) return auth.response;

  try {
    const { name, shortName, yearFounded, homeVenueId, homeVenueName, email, phone, logoUrl, bannerUrl, colours, history, featured } =
      await request.json();

    // homeVenueName lets a League Manager set a club's home venue by typing
    // its name — reuses an existing Venue row with that name (case/whitespace
    // insensitive) instead of creating a duplicate, or creates one if new.
    let resolvedVenueId: string | null | undefined = homeVenueId !== undefined ? homeVenueId || null : undefined;
    if (homeVenueName !== undefined) {
      const trimmed = String(homeVenueName).trim();
      if (!trimmed) {
        resolvedVenueId = null;
      } else {
        const existingVenue = await prisma.venue.findFirst({
          where: { name: { equals: trimmed, mode: 'insensitive' } },
        });
        resolvedVenueId = existingVenue ? existingVenue.id : (await prisma.venue.create({ data: { name: trimmed } })).id;
      }
    }

    const club = await prisma.club.update({
      where: { id: params.id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(shortName !== undefined ? { shortName: shortName || null } : {}),
        ...(yearFounded !== undefined ? { yearFounded: yearFounded ? Number(yearFounded) : null } : {}),
        ...(resolvedVenueId !== undefined ? { homeVenueId: resolvedVenueId } : {}),
        ...(email !== undefined ? { email: email || null } : {}),
        ...(phone !== undefined ? { phone: phone || null } : {}),
        ...(logoUrl !== undefined ? { logoUrl: logoUrl || null } : {}),
        ...(bannerUrl !== undefined ? { bannerUrl: bannerUrl || null } : {}),
        ...(colours !== undefined ? { colours: colours || null } : {}),
        ...(history !== undefined ? { history: history || null } : {}),
        ...(featured !== undefined ? { featured: Boolean(featured) } : {}),
      },
      include: { homeVenue: true },
    });

    await logAudit({ userId: auth.user.sub, action: 'CLUB_UPDATED', module: 'clubs', targetId: params.id, detail: club.name });

    return NextResponse.json({ success: true, data: club });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to update club' },
      { status: 500 }
    );
  }
}

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const club = await prisma.club.findUnique({
    where: { id: params.id },
    select: {
      ...CLUB_SELECT,
      homeVenue: true,
      players: { where: { approved: true }, select: PLAYER_SELECT, orderBy: { lastName: 'asc' } },
      managers: { where: { role: 'TEAM_MANAGER' }, select: PERSON_NAME_SELECT },
    },
  });

  if (!club) {
    return NextResponse.json({ success: false, error: 'Club not found' }, { status: 404 });
  }

  const [homeFixtures, awayFixtures] = await Promise.all([
    prisma.fixture.findMany({
      where: { homeClubId: club.id, status: 'COMPLETED' },
      include: { awayClub: true },
      orderBy: { fixtureDate: 'desc' },
      take: 5,
    }),
    prisma.fixture.findMany({
      where: { awayClubId: club.id, status: 'COMPLETED' },
      include: { homeClub: true },
      orderBy: { fixtureDate: 'desc' },
      take: 5,
    }),
  ]);

  const recentResults = [
    ...homeFixtures.map((f) => ({
      id: f.id,
      opponent: f.awayClub.name,
      home: true,
      forScore: f.homeScore,
      againstScore: f.awayScore,
      fixtureDate: f.fixtureDate,
    })),
    ...awayFixtures.map((f) => ({
      id: f.id,
      opponent: f.homeClub.name,
      home: false,
      forScore: f.awayScore,
      againstScore: f.homeScore,
      fixtureDate: f.fixtureDate,
    })),
  ]
    .sort((a, b) => new Date(b.fixtureDate).getTime() - new Date(a.fixtureDate).getTime())
    .slice(0, 5);

  return NextResponse.json({ success: true, data: { ...club, recentResults } });
}
