package main

import (
	"fmt"
	"maps"
	"strings"
)

var defaultGameRules = map[string]string{
	"deltaforceclient-win64-shipping.exe": "三角洲行动",
	"valorant-win64-shipping.exe":         "无畏契约",
	"tslgame.exe":                         "PUBG: 绝地求生",
	"r5apex.exe":                          "Apex 英雄",
	"cs2.exe":                             "Counter-Strike 2",
	"league of legends.exe":               "英雄联盟",
}

func mergeGameRules(configured map[string]string) (map[string]string, error) {
	// An explicitly empty games object keeps game detection disabled.
	if configured != nil && len(configured) == 0 {
		return map[string]string{}, nil
	}

	rules := maps.Clone(defaultGameRules)
	for exe, name := range configured {
		exe = strings.ToLower(strings.TrimSpace(exe))
		if strings.ContainsAny(exe, `/\:`) || !strings.HasSuffix(exe, ".exe") || strings.TrimSpace(name) == "" {
			return nil, fmt.Errorf("invalid game rule %q", exe)
		}
		rules[exe] = name
	}
	return rules, nil
}
