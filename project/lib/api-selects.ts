// Allow-listed columns for API responses. A response returns a field because it
// is named here, never because it happened to be on the record: `include: { x:
// true }` on a User or Player sends password hashes and National ID numbers.

export const CLUB_SELECT = {
  id: true,
  name: true,
  shortName: true,
  yearFounded: true,
  homeVenueId: true,
  logoUrl: true,
  bannerUrl: true,
  colours: true,
  history: true,
  featured: true,
} as const;

// Deliberately absent: idNumber, dateOfBirth and the approval/rejection fields.
export const PLAYER_SELECT = {
  id: true,
  clubId: true,
  firstName: true,
  middleName: true,
  lastName: true,
  playerNumber: true,
  position: true,
  photoUrl: true,
  height: true,
  weight: true,
  county: true,
  preferredFoot: true,
  featured: true,
  goals: true,
  registrationNumber: true,
  club: { select: CLUB_SELECT },
} as const;

export const PERSON_NAME_SELECT = { id: true, firstName: true, lastName: true } as const;

// The referee's report notes and review status are internal, so they are not
// part of the public fixture. Staff routes add REPORT_SELECT.
export const FIXTURE_SELECT = {
  id: true,
  homeClubId: true,
  awayClubId: true,
  venueId: true,
  fixtureDate: true,
  kickoffTime: true,
  round: true,
  featured: true,
  status: true,
  homeScore: true,
  awayScore: true,
  homeClub: { select: CLUB_SELECT },
  awayClub: { select: CLUB_SELECT },
  venue: true,
} as const;

export const REPORT_SELECT = { reportStatus: true, reportSubmittedAt: true, reportNotes: true } as const;
