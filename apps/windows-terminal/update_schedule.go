package main

import "time"

// A nil process scan means Windows could not enumerate the running programs.
func updateCanActivate(now time.Time, hour int, runningGames []string) bool {
	return now.Hour() == hour && runningGames != nil && len(runningGames) == 0
}
