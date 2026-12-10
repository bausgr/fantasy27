-- CreateTable
CREATE TABLE "teams" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "abbreviated_name" TEXT,
    "editorial_name" TEXT,
    "tv_code" TEXT,
    "country_code" TEXT,
    "country_name" TEXT,
    "city" TEXT,
    "venue_code" TEXT,
    "address" TEXT,
    "website" TEXT,
    "tickets_url" TEXT,
    "twitter_account" TEXT,
    "president" TEXT,
    "phone" TEXT,
    "crest_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "players" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "alias" TEXT,
    "passport_name" TEXT,
    "passport_surname" TEXT,
    "jersey_name" TEXT,
    "abbreviated_name" TEXT,
    "country_code" TEXT,
    "country_name" TEXT,
    "height" INTEGER,
    "weight" INTEGER,
    "birth_date" DATE,
    "birth_country_code" TEXT,
    "birth_country_name" TEXT,
    "is_referee" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "players_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "season_rosters" (
    "external_id" INTEGER NOT NULL,
    "season_code" TEXT NOT NULL,
    "team_code" TEXT NOT NULL,
    "player_code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "type_name" TEXT,
    "active" BOOLEAN NOT NULL,
    "start_date" TIMESTAMP(3),
    "end_date" TIMESTAMP(3),
    "dorsal" TEXT,
    "position" INTEGER,
    "position_name" TEXT,
    "last_team" TEXT,
    "headshot_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "season_rosters_pkey" PRIMARY KEY ("external_id")
);

-- CreateTable
CREATE TABLE "games" (
    "game_code" TEXT NOT NULL,
    "season_code" TEXT NOT NULL,
    "game" INTEGER NOT NULL,
    "gameday" INTEGER NOT NULL,
    "round" TEXT NOT NULL,
    "group_name" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "start_time" TEXT,
    "end_time" TEXT,
    "arena_code" TEXT,
    "arena_name" TEXT,
    "arena_capacity" INTEGER,
    "home_team" TEXT NOT NULL,
    "home_code" TEXT NOT NULL,
    "home_tv" TEXT,
    "away_team" TEXT NOT NULL,
    "away_code" TEXT NOT NULL,
    "away_tv" TEXT,
    "confirmed_date" BOOLEAN NOT NULL,
    "confirmed_time" BOOLEAN NOT NULL,
    "played" BOOLEAN NOT NULL,
    "stats_synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "games_pkey" PRIMARY KEY ("game_code")
);

-- CreateTable
CREATE TABLE "player_game_stats" (
    "game_code" TEXT NOT NULL,
    "player_code" TEXT NOT NULL,
    "team_code" TEXT NOT NULL,
    "is_home" BOOLEAN NOT NULL,
    "dorsal" INTEGER,
    "start_five" BOOLEAN NOT NULL,
    "start_five2" BOOLEAN NOT NULL,
    "time_played" INTEGER NOT NULL,
    "valuation" INTEGER NOT NULL,
    "points" INTEGER NOT NULL,
    "field_goals_made_2" INTEGER NOT NULL,
    "field_goals_attempted_2" INTEGER NOT NULL,
    "field_goals_made_3" INTEGER NOT NULL,
    "field_goals_attempted_3" INTEGER NOT NULL,
    "free_throws_made" INTEGER NOT NULL,
    "free_throws_attempted" INTEGER NOT NULL,
    "field_goals_made_total" INTEGER NOT NULL,
    "field_goals_attempted_total" INTEGER NOT NULL,
    "accuracy_made" INTEGER NOT NULL,
    "accuracy_attempted" INTEGER NOT NULL,
    "total_rebounds" INTEGER NOT NULL,
    "defensive_rebounds" INTEGER NOT NULL,
    "offensive_rebounds" INTEGER NOT NULL,
    "assistances" INTEGER NOT NULL,
    "steals" INTEGER NOT NULL,
    "turnovers" INTEGER NOT NULL,
    "blocks_favour" INTEGER NOT NULL,
    "blocks_against" INTEGER NOT NULL,
    "fouls_commited" INTEGER NOT NULL,
    "fouls_received" INTEGER NOT NULL,
    "plus_minus" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "player_game_stats_pkey" PRIMARY KEY ("game_code","player_code")
);

-- CreateIndex
CREATE INDEX "season_rosters_season_code_team_code_idx" ON "season_rosters"("season_code", "team_code");

-- CreateIndex
CREATE INDEX "season_rosters_player_code_idx" ON "season_rosters"("player_code");

-- CreateIndex
CREATE INDEX "games_season_code_played_stats_synced_at_idx" ON "games"("season_code", "played", "stats_synced_at");

-- CreateIndex
CREATE UNIQUE INDEX "games_season_code_game_key" ON "games"("season_code", "game");

-- CreateIndex
CREATE INDEX "player_game_stats_player_code_idx" ON "player_game_stats"("player_code");

-- CreateIndex
CREATE INDEX "player_game_stats_team_code_idx" ON "player_game_stats"("team_code");

-- AddForeignKey
ALTER TABLE "season_rosters" ADD CONSTRAINT "season_rosters_team_code_fkey" FOREIGN KEY ("team_code") REFERENCES "teams"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "season_rosters" ADD CONSTRAINT "season_rosters_player_code_fkey" FOREIGN KEY ("player_code") REFERENCES "players"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "games" ADD CONSTRAINT "games_home_code_fkey" FOREIGN KEY ("home_code") REFERENCES "teams"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "games" ADD CONSTRAINT "games_away_code_fkey" FOREIGN KEY ("away_code") REFERENCES "teams"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_game_stats" ADD CONSTRAINT "player_game_stats_game_code_fkey" FOREIGN KEY ("game_code") REFERENCES "games"("game_code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_game_stats" ADD CONSTRAINT "player_game_stats_player_code_fkey" FOREIGN KEY ("player_code") REFERENCES "players"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_game_stats" ADD CONSTRAINT "player_game_stats_team_code_fkey" FOREIGN KEY ("team_code") REFERENCES "teams"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
