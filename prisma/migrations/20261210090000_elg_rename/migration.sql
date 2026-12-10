-- Rename the 5 raw EuroLeague tables to elg_*. Only names change: columns and rows stay as they are.
-- Primary keys, foreign keys and indexes get the names Prisma expects for the new table names, so there is no drift.
-- (RENAME CONSTRAINT on a primary key also renames its index.)

-- Tables
ALTER TABLE "teams" RENAME TO "elg_teams";
ALTER TABLE "players" RENAME TO "elg_players";
ALTER TABLE "season_rosters" RENAME TO "elg_season_rosters";
ALTER TABLE "games" RENAME TO "elg_games";
ALTER TABLE "player_game_stats" RENAME TO "elg_player_game_stats";

-- Primary keys
ALTER TABLE "elg_teams" RENAME CONSTRAINT "teams_pkey" TO "elg_teams_pkey";
ALTER TABLE "elg_players" RENAME CONSTRAINT "players_pkey" TO "elg_players_pkey";
ALTER TABLE "elg_season_rosters" RENAME CONSTRAINT "season_rosters_pkey" TO "elg_season_rosters_pkey";
ALTER TABLE "elg_games" RENAME CONSTRAINT "games_pkey" TO "elg_games_pkey";
ALTER TABLE "elg_player_game_stats" RENAME CONSTRAINT "player_game_stats_pkey" TO "elg_player_game_stats_pkey";

-- Foreign keys
ALTER TABLE "elg_season_rosters" RENAME CONSTRAINT "season_rosters_team_code_fkey" TO "elg_season_rosters_team_code_fkey";
ALTER TABLE "elg_season_rosters" RENAME CONSTRAINT "season_rosters_player_code_fkey" TO "elg_season_rosters_player_code_fkey";
ALTER TABLE "elg_games" RENAME CONSTRAINT "games_home_code_fkey" TO "elg_games_home_code_fkey";
ALTER TABLE "elg_games" RENAME CONSTRAINT "games_away_code_fkey" TO "elg_games_away_code_fkey";
ALTER TABLE "elg_player_game_stats" RENAME CONSTRAINT "player_game_stats_game_code_fkey" TO "elg_player_game_stats_game_code_fkey";
ALTER TABLE "elg_player_game_stats" RENAME CONSTRAINT "player_game_stats_player_code_fkey" TO "elg_player_game_stats_player_code_fkey";
ALTER TABLE "elg_player_game_stats" RENAME CONSTRAINT "player_game_stats_team_code_fkey" TO "elg_player_game_stats_team_code_fkey";

-- Indexes
ALTER INDEX "season_rosters_season_code_team_code_idx" RENAME TO "elg_season_rosters_season_code_team_code_idx";
ALTER INDEX "season_rosters_player_code_idx" RENAME TO "elg_season_rosters_player_code_idx";
ALTER INDEX "games_season_code_played_stats_synced_at_idx" RENAME TO "elg_games_season_code_played_stats_synced_at_idx";
ALTER INDEX "games_season_code_game_key" RENAME TO "elg_games_season_code_game_key";
ALTER INDEX "player_game_stats_player_code_idx" RENAME TO "elg_player_game_stats_player_code_idx";
ALTER INDEX "player_game_stats_team_code_idx" RENAME TO "elg_player_game_stats_team_code_idx";
