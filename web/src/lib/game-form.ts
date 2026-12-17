import type { Game } from '@/api/types';
import type { GameForm } from '@/components/GameFormFields.vue';
import { toDateInput } from './format';
import { fromDateTimeLocal, toDateTimeLocal } from './game';

export function gameForm(game: Game | null): GameForm {
  const text = (value: string | number | null | undefined) => (value == null ? '' : String(value));
  return {
    game: text(game?.game),
    homeCode: game?.homeCode ?? '',
    awayCode: game?.awayCode ?? '',
    gameday: text(game?.gameday),
    round: game?.round ?? 'RS',
    groupName: game?.groupName ?? 'Regular Season',
    date: toDateInput(game?.date),
    startTime: text(game?.startTime),
    endTime: text(game?.endTime),
    arenaCode: text(game?.arenaCode),
    arenaName: text(game?.arenaName),
    arenaCapacity: text(game?.arenaCapacity),
    homeTv: text(game?.homeTv),
    awayTv: text(game?.awayTv),
    confirmedDate: game?.confirmedDate ?? true,
    confirmedTime: game?.confirmedTime ?? true,
    played: game?.played ?? false,
    tipOffAt: toDateTimeLocal(game?.tipOffAt),
    homeScore: text(game?.homeScore),
    awayScore: text(game?.awayScore),
    overtimes: text(game?.overtimes ?? 0),
    homeOtPoints: text(game?.homeOtPoints ?? 0),
    awayOtPoints: text(game?.awayOtPoints ?? 0),
  };
}

/** Request body: the tip-off goes from the browser's local time to an ISO instant. */
export function gameBody(form: GameForm) {
  return { ...form, tipOffAt: fromDateTimeLocal(form.tipOffAt) };
}

/** PATCH body: everything but the identity fields (game number and teams can't change). */
export function gameUpdateBody(form: GameForm) {
  const { game: _game, homeCode: _home, awayCode: _away, ...fields } = gameBody(form);
  return fields;
}
