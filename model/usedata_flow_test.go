package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/require"
)

func seedFlowQuotaData(t *testing.T, quotaData QuotaData) {
	t.Helper()
	require.NoError(t, DB.Create(&quotaData).Error)
}

func seedFlowLookupData(t *testing.T) {
	t.Helper()
	require.NoError(t, DB.Create(&Channel{Id: 1, Name: "east"}).Error)
	require.NoError(t, DB.Create(&Channel{Id: 2, Name: "west"}).Error)
	require.NoError(t, DB.Create(&Token{Id: 11, UserId: 1, Key: "sk-primary", Name: "primary"}).Error)
	require.NoError(t, DB.Create(&Token{Id: 22, UserId: 2, Key: "sk-backup", Name: "backup"}).Error)
	require.NoError(t, DB.Delete(&Token{Id: 11}).Error)
}

func TestGetFlowQuotaDataUsesQuotaDataRoleSpecificDimensions(t *testing.T) {
	truncateTables(t)
	seedFlowLookupData(t)

	seedFlowQuotaData(t, QuotaData{
		UserID:    1,
		Username:  "alice",
		NodeName:  "node-a",
		TokenID:   11,
		UseGroup:  "vip",
		ModelName: "gpt-a",
		ChannelID: 1,
		CreatedAt: 1000,
		Count:     2,
		Quota:     100,
		TokenUsed: 40,
	})
	seedFlowQuotaData(t, QuotaData{
		UserID:    1,
		Username:  "alice",
		NodeName:  "node-a",
		TokenID:   11,
		UseGroup:  "vip",
		ModelName: "gpt-a",
		ChannelID: 1,
		CreatedAt: 1100,
		Count:     1,
		Quota:     50,
		TokenUsed: 20,
	})
	seedFlowQuotaData(t, QuotaData{
		UserID:    1,
		Username:  "alice",
		NodeName:  "node-a",
		TokenID:   11,
		UseGroup:  "vip",
		ModelName: "gpt-a",
		ChannelID: 2,
		CreatedAt: 1200,
		Count:     1,
		Quota:     25,
		TokenUsed: 10,
	})
	seedFlowQuotaData(t, QuotaData{
		UserID:    2,
		Username:  "bob",
		NodeName:  "node-b",
		TokenID:   22,
		UseGroup:  "default",
		ModelName: "gpt-b",
		ChannelID: 1,
		CreatedAt: 1300,
		Count:     3,
		Quota:     70,
		TokenUsed: 30,
	})
	seedFlowQuotaData(t, QuotaData{
		UserID:    1,
		Username:  "alice",
		ModelName: "legacy",
		CreatedAt: 1400,
		Count:     99,
		Quota:     999,
		TokenUsed: 999,
	})

	rootRows, err := GetFlowQuotaData(900, 2000, "", 0, common.RoleRootUser)
	require.NoError(t, err)
	require.Len(t, rootRows, 3)
	// Token 11 was soft-deleted, so its name is intentionally left empty for the
	// frontend to render a localized "deleted (id)" label instead.
	require.Equal(t, FlowQuotaData{
		UserID:      1,
		Username:    "alice",
		NodeName:    "node-a",
		TokenID:     11,
		TokenName:   "",
		UseGroup:    "vip",
		ChannelID:   1,
		ChannelName: "east",
		ModelName:   "gpt-a",
		TokenUsed:   60,
		Count:       3,
		Quota:       150,
	}, *rootRows[0])
	// A token that still exists resolves to its current name.
	require.Equal(t, 22, rootRows[1].TokenID)
	require.Equal(t, "backup", rootRows[1].TokenName)

	adminRows, err := GetFlowQuotaData(900, 2000, "alice", 0, common.RoleAdminUser)
	require.NoError(t, err)
	require.Len(t, adminRows, 2)
	require.Equal(t, 0, adminRows[0].TokenID)
	require.Empty(t, adminRows[0].TokenName)
	require.Empty(t, adminRows[0].NodeName)
	require.Equal(t, "alice", adminRows[0].Username)
	require.Equal(t, "vip", adminRows[0].UseGroup)
	require.Equal(t, "east", adminRows[0].ChannelName)
	require.Equal(t, 150, adminRows[0].Quota)

	selfRows, err := GetFlowQuotaData(900, 2000, "", 1, common.RoleCommonUser)
	require.NoError(t, err)
	require.Len(t, selfRows, 1)
	require.Empty(t, selfRows[0].Username)
	require.Equal(t, 0, selfRows[0].ChannelID)
	require.Empty(t, selfRows[0].ChannelName)
	require.Empty(t, selfRows[0].TokenName)
	require.Equal(t, "vip", selfRows[0].UseGroup)
	require.Equal(t, 175, selfRows[0].Quota)
}

func TestGetAllQuotaDatesFiltersByModelAndChannel(t *testing.T) {
	truncateTables(t)

	seedFlowQuotaData(t, QuotaData{UserID: 1, Username: "alice", ModelName: "gpt-a", ChannelID: 1, CreatedAt: 1000, Count: 2, Quota: 100, TokenUsed: 40})
	seedFlowQuotaData(t, QuotaData{UserID: 2, Username: "bob", ModelName: "gpt-a", ChannelID: 2, CreatedAt: 1000, Count: 1, Quota: 50, TokenUsed: 20})
	seedFlowQuotaData(t, QuotaData{UserID: 1, Username: "alice", ModelName: "gpt-b", ChannelID: 1, CreatedAt: 1000, Count: 3, Quota: 70, TokenUsed: 30})

	rows, err := GetAllQuotaDates(900, 2000, "", QuotaDataFilter{})
	require.NoError(t, err)
	require.Len(t, rows, 2)

	rows, err = GetAllQuotaDates(900, 2000, "", QuotaDataFilter{ModelName: "gpt-a"})
	require.NoError(t, err)
	// Same model on two channels still aggregates into one row per hour.
	require.Len(t, rows, 1)
	require.Equal(t, "gpt-a", rows[0].ModelName)
	require.Equal(t, 3, rows[0].Count)
	require.Equal(t, 60, rows[0].TokenUsed)

	rows, err = GetAllQuotaDates(900, 2000, "", QuotaDataFilter{ChannelID: 2})
	require.NoError(t, err)
	require.Len(t, rows, 1)
	require.Equal(t, "gpt-a", rows[0].ModelName)
	require.Equal(t, 1, rows[0].Count)

	rows, err = GetAllQuotaDates(900, 2000, "", QuotaDataFilter{ModelName: "gpt-b", ChannelID: 2})
	require.NoError(t, err)
	require.Empty(t, rows)

	rows, err = GetAllQuotaDates(900, 2000, "alice", QuotaDataFilter{ChannelID: 1})
	require.NoError(t, err)
	require.Len(t, rows, 2)

	selfRows, err := GetQuotaDataByUserId(2, 900, 2000, QuotaDataFilter{ModelName: "gpt-b"})
	require.NoError(t, err)
	require.Empty(t, selfRows)
	selfRows, err = GetQuotaDataByUserId(2, 900, 2000, QuotaDataFilter{ModelName: "gpt-a"})
	require.NoError(t, err)
	require.Len(t, selfRows, 1)
	require.Equal(t, 20, selfRows[0].TokenUsed)
}

func TestGetModelChannelUsageAggregatesPerChannel(t *testing.T) {
	truncateTables(t)
	seedFlowLookupData(t)

	seedFlowQuotaData(t, QuotaData{UserID: 1, Username: "alice", ModelName: "gpt-a", ChannelID: 1, CreatedAt: 1000, Count: 2, Quota: 100, TokenUsed: 40})
	seedFlowQuotaData(t, QuotaData{UserID: 2, Username: "bob", ModelName: "gpt-a", ChannelID: 2, CreatedAt: 1100, Count: 1, Quota: 50, TokenUsed: 60})
	seedFlowQuotaData(t, QuotaData{UserID: 1, Username: "alice", ModelName: "gpt-b", ChannelID: 1, CreatedAt: 1200, Count: 3, Quota: 70, TokenUsed: 30})

	seedLog := func(logType int, channelId int, modelName string, useTime int) {
		t.Helper()
		require.NoError(t, LOG_DB.Create(&Log{
			UserId:    1,
			Username:  "alice",
			Type:      logType,
			ChannelId: channelId,
			ModelName: modelName,
			UseTime:   useTime,
			CreatedAt: 1000,
		}).Error)
	}
	// Channel 1 (gpt-a only): 2 ok + 1 error, use times 2s/4s/0s → avg 2s, 66.7%.
	seedLog(LogTypeConsume, 1, "gpt-a", 2)
	seedLog(LogTypeConsume, 1, "gpt-a", 4)
	seedLog(LogTypeError, 1, "gpt-a", 0)
	// Channel 2 (gpt-a): 1 ok, 6s → 100%.
	seedLog(LogTypeConsume, 2, "gpt-a", 6)
	// Channel 1 gpt-b rows must stay out of the gpt-a model-scoped result.
	seedLog(LogTypeConsume, 1, "gpt-b", 100)

	rows, err := GetModelChannelUsage(900, 2000, "gpt-a")
	require.NoError(t, err)
	require.Len(t, rows, 2)
	// Ordered by token_used DESC; channel 2 has more tokens for gpt-a.
	require.Equal(t, 2, rows[0].ChannelId)
	require.Equal(t, "west", rows[0].ChannelName)
	require.Equal(t, 60, rows[0].TokenUsed)
	require.Equal(t, 1, rows[0].Count)
	require.NotNil(t, rows[0].SuccessRate)
	require.InDelta(t, 100.0, *rows[0].SuccessRate, 0.001)
	require.NotNil(t, rows[0].AvgUseTimeSeconds)
	require.InDelta(t, 6.0, *rows[0].AvgUseTimeSeconds, 0.001)
	require.Equal(t, 1, rows[1].ChannelId)
	require.Equal(t, "east", rows[1].ChannelName)
	require.Equal(t, 40, rows[1].TokenUsed)
	require.Equal(t, 2, rows[1].Count)
	require.NotNil(t, rows[1].SuccessRate)
	require.InDelta(t, 200.0/3.0, *rows[1].SuccessRate, 0.001)
	require.NotNil(t, rows[1].AvgUseTimeSeconds)
	require.InDelta(t, 2.0, *rows[1].AvgUseTimeSeconds, 0.001)

	// Empty model name aggregates across all models; deleted channels keep an
	// empty name for the frontend to label.
	seedFlowQuotaData(t, QuotaData{UserID: 1, Username: "alice", ModelName: "gpt-a", ChannelID: 99, CreatedAt: 1300, Count: 1, Quota: 10, TokenUsed: 10})
	rows, err = GetModelChannelUsage(900, 2000, "")
	require.NoError(t, err)
	require.Len(t, rows, 3)
	// Channel 1 aggregates both models: 40 + 30 tokens, 2 + 3 calls; perf now
	// spans gpt-a + gpt-b logs: 4 requests, 3 ok → 75%, avg 26.5s.
	require.Equal(t, 1, rows[0].ChannelId)
	require.Equal(t, "east", rows[0].ChannelName)
	require.Equal(t, 70, rows[0].TokenUsed)
	require.Equal(t, 5, rows[0].Count)
	require.InDelta(t, 75.0, *rows[0].SuccessRate, 0.001)
	require.InDelta(t, 26.5, *rows[0].AvgUseTimeSeconds, 0.001)
	// Channel 99 has quota_data but no logs: performance stays nil.
	require.Equal(t, 99, rows[2].ChannelId)
	require.Empty(t, rows[2].ChannelName)
	require.Nil(t, rows[2].SuccessRate)
	require.Nil(t, rows[2].AvgUseTimeSeconds)
}

func TestGetPerfFlowDataSlicesByUserAndResolvesChannels(t *testing.T) {
	truncateTables(t)
	seedFlowLookupData(t)

	seedFlowQuotaData(t, QuotaData{UserID: 1, Username: "alice", ModelName: "gpt-a", ChannelID: 1, CreatedAt: 1000, Count: 2, Quota: 100, TokenUsed: 40, CacheReadTokens: 10})
	seedFlowQuotaData(t, QuotaData{UserID: 1, Username: "alice", ModelName: "gpt-a", ChannelID: 2, CreatedAt: 1100, Count: 1, Quota: 50, TokenUsed: 60, CacheReadTokens: 30})
	seedFlowQuotaData(t, QuotaData{UserID: 2, Username: "bob", ModelName: "gpt-a", ChannelID: 1, CreatedAt: 1200, Count: 3, Quota: 70, TokenUsed: 30})

	// Self view: one user only, channel names resolved.
	selfRows, err := GetPerfFlowData(900, 2000, 1, "")
	require.NoError(t, err)
	require.Len(t, selfRows, 2)
	require.Equal(t, PerfFlowRow{Username: "alice", ModelName: "gpt-a", ChannelId: 1, ChannelName: "east", TokenUsed: 40, Count: 2, CacheReadTokens: 10}, selfRows[0])
	require.Equal(t, "west", selfRows[1].ChannelName)
	require.Equal(t, int64(30), selfRows[1].CacheReadTokens)

	// Admin view narrowed by username.
	adminRows, err := GetPerfFlowData(900, 2000, 0, "bob")
	require.NoError(t, err)
	require.Len(t, adminRows, 1)
	require.Equal(t, "bob", adminRows[0].Username)
	require.Equal(t, 3, adminRows[0].Count)

	// Admin view without username spans every user.
	allRows, err := GetPerfFlowData(900, 2000, 0, "")
	require.NoError(t, err)
	require.Len(t, allRows, 3)
}

func TestLogQuotaDataSplitsRowsByUseGroupTokenChannelAndNode(t *testing.T) {
	truncateTables(t)
	CacheQuotaDataLock.Lock()
	CacheQuotaData = make(map[string]*QuotaData)
	CacheQuotaDataLock.Unlock()

	LogQuotaData(QuotaDataLogParams{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-a",
		CreatedAt: 3661,
		UseGroup:  "vip",
		TokenID:   11,
		ChannelID: 1,
		NodeName:  "node-a",
		Quota:     100,
		TokenUsed: 40,
	})
	LogQuotaData(QuotaDataLogParams{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-a",
		CreatedAt: 3700,
		UseGroup:  "vip",
		TokenID:   11,
		ChannelID: 1,
		NodeName:  "node-a",
		Quota:     50,
		TokenUsed: 20,
	})
	LogQuotaData(QuotaDataLogParams{
		UserID:    1,
		Username:  "alice",
		ModelName: "gpt-a",
		CreatedAt: 3700,
		UseGroup:  "default",
		TokenID:   11,
		ChannelID: 1,
		NodeName:  "node-a",
		Quota:     25,
		TokenUsed: 10,
	})

	SaveQuotaDataCache()

	var rows []QuotaData
	require.NoError(t, DB.Order("quota DESC").Find(&rows).Error)
	require.Len(t, rows, 2)
	require.Equal(t, int64(3600), rows[0].CreatedAt)
	require.Equal(t, "vip", rows[0].UseGroup)
	require.Equal(t, 11, rows[0].TokenID)
	require.Equal(t, 1, rows[0].ChannelID)
	require.Equal(t, "node-a", rows[0].NodeName)
	require.Equal(t, 2, rows[0].Count)
	require.Equal(t, 150, rows[0].Quota)
	require.Equal(t, 60, rows[0].TokenUsed)
	require.Equal(t, "default", rows[1].UseGroup)
	require.Equal(t, 25, rows[1].Quota)
}
