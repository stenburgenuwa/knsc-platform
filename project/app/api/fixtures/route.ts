import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { FIXTURE_SELECT, PERSON_NAME_SELECT, REPORT_SELECT } from '@/lib/api-selects';
import { optionalAuth, requireAuth } from '@/lib/auth-guard';
import { logAudit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '12');
    const skip = (page - 1) * limit;

    // Public pages want only upcoming games; the admin console passes
    // status=all to manage completed and postponed ones too.
    const statusParam = searchParams.get('status');
    const clubId = searchParams.get('clubId') || undefined;
    // Accepts one status or a comma-separated set, so the match report archive
    // can ask for everything that has ever been filed (SUBMITTED,APPROVED,
    // RETURNED) in one call rather than three.
    const reportStatusParam = searchParams.get('reportStatus') || undefined;
    const reportStatuses = reportStatusParam?.split(',').map((s) => s.trim()).filter(Boolean);
    // Report notes and review status are for league staff, not the public.
    const user = optionalAuth(request);
    const canSeeReports = Boolean(user && ['PLATFORM_OWNER', 'LEAGUE_MANAGER', 'REFEREE_MANAGER'].includes(user.role));

    const where = {
      ...(statusParam === 'all' ? {} : { status: (statusParam as any) || 'UPCOMING' }),
      ...(clubId ? { OR: [{ homeClubId: clubId }, { awayClubId: clubId }] } : {}),
      ...(canSeeReports && reportStatuses?.length ? { reportStatus: { in: reportStatuses as any } } : {}),
    };

    const [fixtures, total] = await Promise.all([
      prisma.fixture.findMany({
        where,
        select: {
          ...FIXTURE_SELECT,
          ...(canSeeReports ? REPORT_SELECT : {}),
          refereeAssignment: { select: { id: true, status: true, referee: { select: PERSON_NAME_SELECT } } },
        },
        orderBy: { fixtureDate: statusParam === 'all' ? 'desc' : 'asc' },
        skip,
        take: limit,
      }),
      prisma.fixture.count({ where }),
    ]);

    return NextResponse.json({
      success: true,
      data: fixtures,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to fetch fixtures' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = requireAuth(request, ['PLATFORM_OWNER', 'LEAGUE_MANAGER']);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const { homeClubId, awayClubId, fixtureDate, kickoffTime } = body;

    if (!homeClubId || !awayClubId || !fixtureDate) {
      return NextResponse.json(
        { success: false, error: 'homeClubId, awayClubId and fixtureDate are required' },
        { status: 400 }
      );
    }
    if (homeClubId === awayClubId) {
      return NextResponse.json({ success: false, error: 'A club cannot play itself' }, { status: 400 });
    }

    // The venue is never chosen manually — it always follows the home club's
    // registered home venue, so the two can never drift out of sync.
    const homeClub = await prisma.club.findUnique({ where: { id: homeClubId } });
    if (!homeClub) {
      return NextResponse.json({ success: false, error: 'Home club not found' }, { status: 404 });
    }

    const fixture = await prisma.fixture.create({
      data: {
        homeClubId,
        awayClubId,
        venueId: homeClub.homeVenueId,
        fixtureDate: new Date(fixtureDate),
        kickoffTime: kickoffTime || null,
      },
      include: { homeClub: true, awayClub: true, venue: true },
    });

    await logAudit({
      userId: auth.user.sub,
      action: 'FIXTURE_CREATED',
      module: 'fixtures',
      targetId: fixture.id,
      detail: `${fixture.homeClub.name} vs ${fixture.awayClub.name}`,
    });

    return NextResponse.json({ success: true, data: fixture }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to create fixture' },
      { status: 500 }
    );
  }
}
