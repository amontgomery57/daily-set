# Style match

Builds `public/style/data.json` for dailyset.net/style.

1. Export games (Supabase; no usernames leave the database, only a hash). Split by `id % 3` if it times out:

```sql
select json_agg(json_build_array(encode(substr(sha256(convert_to(lower(trim(name)),'UTF8')),1,6),'hex'),date,completed_at,splits,misses))
from results where jsonb_typeof(splits)='array' and time_seconds between 12 and 3600;

select json_object_agg(date,(select string_agg(left(c->>'color',1)||left(c->>'shape',1)||left(c->>'shading',2)||(c->>'number'),' ' order by o)
  from jsonb_array_elements(cards) with ordinality y(c,o))) from puzzles;
```

2. `python3 build.py games.json puzzles.json ../../public/style/data.json` (needs numpy)
3. Update the "through" date in `public/style/index.html`.

How it works:

- **Search habits (13):** a choice model of which set is taken from those still on the board.
- **Rhythm (2) and mistakes (5):** averages per game, adjusted for the puzzle where it matters.
- The player's usual speed is removed from every trait.
- Each number is shrunk toward the typical regular by how noisy it is, then weighted by how reliable it is.
- A soft cap (`CAP`) keeps one extreme trait from swinging a whole match.
- Half of the uncertainty (`UNC`) counts as distance. In tests that left players with few games unbiased and recognized players best without breaking the ranges. 50% = the median pair of players with 60+ games.

Gotchas:

- Mistakes were not recorded before 21-22 July 2026. Those games are "unknown", never "no mistakes".
- Tap speed is left out on purpose: phones tap faster than desktops, so it measures the device.
- Do not use device, time zone or language. They identify a person's setup, not their style.
