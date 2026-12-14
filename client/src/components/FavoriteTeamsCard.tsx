import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useFavoriteTeams } from './GameFinder';
import { TeamPicker, TeamChip, sameTeam, type Team } from './TeamPicker';

const MAX = 10;

/** Settings: choose up to 10 favourite teams. Saves on every change. */
export function FavoriteTeamsCard() {
  const queryClient = useQueryClient();
  const { data: favorites = [], isLoading } = useFavoriteTeams();
  const [error, setError] = useState('');

  const save = async (teams: Team[]) => {
    setError('');
    const previous = favorites;
    queryClient.setQueryData(['favoriteTeams'], teams);
    try {
      const { data } = await api.put('/sports/favorites', { teams: teams.map(({ league, name }) => ({ league, name })) });
      queryClient.setQueryData(['favoriteTeams'], data);
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    } catch (err: any) {
      queryClient.setQueryData(['favoriteTeams'], previous);
      setError(err.response?.data?.error || 'Couldn’t save your teams. Please try again.');
    }
  };

  return (
    <div className="card mb-4">
      <h2 className="font-semibold mb-1">Favorite teams</h2>
      <p className="text-gray-400 text-sm mb-3">
        They’re one tap away when you log a game, and your profile’s Stats show their record when you’re there.
      </p>
      {favorites.length > 0 && (
        <ul className="flex flex-wrap gap-2 mb-3" aria-label="Your favorite teams">
          {favorites.map((t) => (
            <li key={`${t.league}-${t.name}`}>
              <TeamChip team={t} onRemove={() => save(favorites.filter((f) => !sameTeam(f, t)))} />
            </li>
          ))}
        </ul>
      )}
      {!isLoading && (favorites.length < MAX ? (
        <TeamPicker label="Add a team" exclude={favorites}
          onSelect={(t) => save([...favorites, t])} />
      ) : (
        <p className="text-xs text-gray-500">That’s {MAX}, the most you can pick. Remove one to add another.</p>
      ))}
      {error && <p role="alert" className="text-sm text-stub-red mt-2">{error}</p>}
    </div>
  );
}
