-- Private and public leagues (Classic). Hand-written; new objects only.
-- A league's points are userteams.season_score - league_members.points_before (the team's Rounds before the league's
-- first Round), so completing a Turn writes nothing here. points_before stays null until that Round is the current one.

CREATE TYPE "LeagueVisibility" AS ENUM ('PRIVATE', 'PUBLIC');
CREATE TYPE "LeagueMode" AS ENUM ('CLASSIC', 'H2H');

CREATE TABLE leagues (
  id             SERIAL PRIMARY KEY,
  competition    TEXT NOT NULL DEFAULT 'E',
  season_code    TEXT NOT NULL,
  name           TEXT NOT NULL,
  name_key       TEXT NOT NULL,
  visibility     "LeagueVisibility" NOT NULL,
  mode           "LeagueMode" NOT NULL DEFAULT 'CLASSIC',
  owner_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  first_round_id INTEGER NOT NULL REFERENCES rounds(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  max_teams      INTEGER CHECK (max_teams >= 2),
  member_count   INTEGER NOT NULL DEFAULT 0 CHECK (member_count >= 0),
  join_code      TEXT,
  hidden_at      TIMESTAMP(3),
  deleted_at     TIMESTAMP(3),
  created_at     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((visibility = 'PRIVATE') = (join_code IS NOT NULL)),
  CHECK (max_teams IS NULL OR member_count <= max_teams)
);
CREATE UNIQUE INDEX leagues_join_code_key ON leagues (join_code);
CREATE UNIQUE INDEX leagues_public_name_key ON leagues (competition, season_code, name_key)
  WHERE visibility = 'PUBLIC' AND deleted_at IS NULL;
CREATE INDEX leagues_public_list_idx ON leagues (competition, season_code, member_count DESC, id)
  WHERE visibility = 'PUBLIC' AND deleted_at IS NULL AND hidden_at IS NULL;

CREATE TABLE league_members (
  id             SERIAL PRIMARY KEY,
  league_id      INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE ON UPDATE CASCADE,
  userteam_id    INTEGER REFERENCES userteams(id) ON DELETE SET NULL ON UPDATE CASCADE,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  created_league BOOLEAN NOT NULL DEFAULT false,
  points_before  NUMERIC(7,1),
  joined_at      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  left_at        TIMESTAMP(3),
  removed_at     TIMESTAMP(3),
  CHECK (removed_at IS NULL OR left_at IS NOT NULL)
);
CREATE UNIQUE INDEX league_members_one_team_key ON league_members (league_id, user_id) WHERE left_at IS NULL;
CREATE INDEX league_members_team_idx ON league_members (userteam_id) WHERE left_at IS NULL;
CREATE INDEX league_members_user_idx ON league_members (user_id);
CREATE INDEX league_members_to_fill_idx ON league_members (league_id) WHERE points_before IS NULL AND left_at IS NULL;

-- The Rules page's section, last in the list; the admin can edit it.
INSERT INTO content_sections (page, anchor, heading, body, sort_order, updated_at)
SELECT 'rules', 'leagues', 'Leagues', $t$Create a league for your friends or one that everyone can join. A private league is joined with a code, which only its owner sees. A public league is in the list of public leagues.

- A team can be in up to 20 leagues, 5 of them created by it.
- Only one of your two teams can be in the same league.
- A league starts at the Round its owner picks and ends with the season.
- You can join later too: all your team's points since the league's first Round count.
- With equal points, the team that is higher in the Global League comes first.
- If the owner leaves, the member who joined first becomes the new owner.$t$,
       coalesce(max(sort_order), 0) + 1, CURRENT_TIMESTAMP
  FROM content_sections WHERE page = 'rules'
ON CONFLICT (page, anchor) DO NOTHING;
