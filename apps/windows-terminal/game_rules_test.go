package main

import (
	"maps"
	"testing"
)

func TestGameRulesExtendExistingPilotConfig(t *testing.T) {
	rules, err := mergeGameRules(map[string]string{
		"cs2.exe":                       "Counter-Strike 2",
		"League of Legends.exe":         "英雄联盟",
		" VALORANT-Win64-Shipping.exe ": "无畏契约（试点）",
		"CustomGame.EXE":                "门店自定义游戏",
	})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"deltaforceclient-win64-shipping.exe": "三角洲行动",
		"valorant-win64-shipping.exe":         "无畏契约（试点）",
		"tslgame.exe":                         "PUBG: 绝地求生",
		"r5apex.exe":                          "Apex 英雄",
		"cs2.exe":                             "Counter-Strike 2",
		"league of legends.exe":               "英雄联盟",
		"customgame.exe":                      "门店自定义游戏",
	}
	if !maps.Equal(rules, want) {
		t.Fatalf("merged rules = %v, want %v", rules, want)
	}
	defaults, err := mergeGameRules(nil)
	if err != nil || defaults["valorant-win64-shipping.exe"] != "无畏契约" || defaults["customgame.exe"] != "" {
		t.Fatalf("default rules = %v, error = %v", defaults, err)
	}
}

func TestEmptyGameRulesDisableDetection(t *testing.T) {
	rules, err := mergeGameRules(map[string]string{})
	if err != nil || len(rules) != 0 {
		t.Fatalf("disabled rules = %v, error = %v", rules, err)
	}
}

func TestGameRulesRejectExecutablePaths(t *testing.T) {
	for _, path := range []string{`C:\Games\game.exe`, `C:game.exe`, `games/game.exe`} {
		if _, err := mergeGameRules(map[string]string{path: "测试游戏"}); err == nil {
			t.Errorf("accepted path %q as a game process name", path)
		}
	}
}
