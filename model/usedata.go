package model

import (
	"fmt"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// QuotaData 柱状图数据
type QuotaData struct {
	Id                  int    `json:"id"`
	UserID              int    `json:"user_id" gorm:"index"`
	Username            string `json:"username" gorm:"index:idx_qdt_model_user_name,priority:2;size:64;default:''"`
	ModelName           string `json:"model_name" gorm:"index:idx_qdt_model_user_name,priority:1;size:64;default:''"`
	CreatedAt           int64  `json:"created_at" gorm:"bigint;index:idx_qdt_created_at,priority:2"`
	UseGroup            string `json:"use_group" gorm:"index;size:64;default:''"`
	TokenID             int    `json:"token_id" gorm:"index;default:0"`
	ChannelID           int    `json:"channel_id" gorm:"index;default:0"`
	NodeName            string `json:"node_name" gorm:"index;size:64;default:''"`
	TokenUsed           int    `json:"token_used" gorm:"default:0"`
	Count               int    `json:"count" gorm:"default:0"`
	Quota               int    `json:"quota" gorm:"default:0"`
	CacheReadTokens     int64  `json:"cache_read_tokens" gorm:"default:0"`
	CacheCreationTokens int64  `json:"cache_creation_tokens" gorm:"default:0"`
}

type QuotaDataLogParams struct {
	UserID              int
	Username            string
	ModelName           string
	Quota               int
	CreatedAt           int64
	TokenUsed           int
	CacheReadTokens     int64
	CacheCreationTokens int64
	UseGroup            string
	TokenID             int
	ChannelID           int
	NodeName            string
}

func UpdateQuotaData() {
	for {
		if common.DataExportEnabled {
			common.SysLog(common.LogText("updating dashboard data..."))
			SaveQuotaDataCache()
		}
		time.Sleep(time.Duration(common.DataExportInterval) * time.Minute)
	}
}

var CacheQuotaData = make(map[string]*QuotaData)
var CacheQuotaDataLock = sync.Mutex{}

func logQuotaDataCache(quotaData *QuotaData) {
	key := fmt.Sprintf("%d\x00%s\x00%s\x00%d\x00%s\x00%d\x00%d\x00%s",
		quotaData.UserID,
		quotaData.Username,
		quotaData.ModelName,
		quotaData.CreatedAt,
		quotaData.UseGroup,
		quotaData.TokenID,
		quotaData.ChannelID,
		quotaData.NodeName,
	)
	count := quotaData.Count
	quota := quotaData.Quota
	tokenUsed := quotaData.TokenUsed
	cachedQuotaData, ok := CacheQuotaData[key]
	if ok {
		cachedQuotaData.Count += count
		cachedQuotaData.Quota += quota
		cachedQuotaData.TokenUsed += tokenUsed
		cachedQuotaData.CacheReadTokens += quotaData.CacheReadTokens
		cachedQuotaData.CacheCreationTokens += quotaData.CacheCreationTokens
		quotaData = cachedQuotaData
	}
	CacheQuotaData[key] = quotaData
}

func LogQuotaData(params QuotaDataLogParams) {
	// 只精确到小时
	createdAt := params.CreatedAt - (params.CreatedAt % 3600)
	quotaData := &QuotaData{
		UserID:              params.UserID,
		Username:            params.Username,
		ModelName:           params.ModelName,
		CreatedAt:           createdAt,
		UseGroup:            params.UseGroup,
		TokenID:             params.TokenID,
		ChannelID:           params.ChannelID,
		NodeName:            params.NodeName,
		Count:               1,
		Quota:               params.Quota,
		TokenUsed:           params.TokenUsed,
		CacheReadTokens:     max(0, params.CacheReadTokens),
		CacheCreationTokens: max(0, params.CacheCreationTokens),
	}

	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	logQuotaDataCache(quotaData)
}

func SaveQuotaDataCache() {
	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	size := len(CacheQuotaData)
	// 如果缓存中有数据，就保存到数据库中
	// 1. 先查询数据库中是否有数据
	// 2. 如果有数据，就更新数据
	// 3. 如果没有数据，就插入数据
	for _, quotaData := range CacheQuotaData {
		quotaDataDB := &QuotaData{}
		DB.Table("quota_data").
			Where("user_id = ? and username = ? and model_name = ? and created_at = ? and use_group = ? and token_id = ? and channel_id = ? and node_name = ?",
				quotaData.UserID, quotaData.Username, quotaData.ModelName, quotaData.CreatedAt, quotaData.UseGroup, quotaData.TokenID, quotaData.ChannelID, quotaData.NodeName).
			First(quotaDataDB)
		if quotaDataDB.Id > 0 {
			//quotaDataDB.Count += quotaData.Count
			//quotaDataDB.Quota += quotaData.Quota
			//DB.Table("quota_data").Save(quotaDataDB)
			increaseQuotaData(quotaData)
		} else {
			DB.Table("quota_data").Create(quotaData)
		}
	}
	CacheQuotaData = make(map[string]*QuotaData)
	common.SysLog(common.LogText("saved dashboard data, %d records", size))
}

func increaseQuotaData(quotaData *QuotaData) {
	err := DB.Table("quota_data").
		Where("user_id = ? and username = ? and model_name = ? and created_at = ? and use_group = ? and token_id = ? and channel_id = ? and node_name = ?",
			quotaData.UserID, quotaData.Username, quotaData.ModelName, quotaData.CreatedAt, quotaData.UseGroup, quotaData.TokenID, quotaData.ChannelID, quotaData.NodeName).
		Updates(map[string]any{
			"count":                 gorm.Expr("count + ?", quotaData.Count),
			"quota":                 gorm.Expr("quota + ?", quotaData.Quota),
			"token_used":            gorm.Expr("token_used + ?", quotaData.TokenUsed),
			"cache_read_tokens":     gorm.Expr("cache_read_tokens + ?", quotaData.CacheReadTokens),
			"cache_creation_tokens": gorm.Expr("cache_creation_tokens + ?", quotaData.CacheCreationTokens),
		}).Error
	if err != nil {
		common.SysLog(common.LogText("increaseQuotaData error: %s", err))
	}
}

// QuotaDataFilter narrows dashboard quota queries to one model and/or channel.
// Zero values mean "no restriction".
type QuotaDataFilter struct {
	ModelName string
	ChannelID int
}

func applyQuotaDataFilter(tx *gorm.DB, filter QuotaDataFilter) *gorm.DB {
	if filter.ModelName != "" {
		tx = tx.Where("model_name = ?", filter.ModelName)
	}
	if filter.ChannelID > 0 {
		tx = tx.Where("channel_id = ?", filter.ChannelID)
	}
	return tx
}

func GetQuotaDataByUsername(username string, startTime int64, endTime int64, filter QuotaDataFilter) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	err = applyQuotaDataFilter(DB.Table("quota_data"), filter).
		Select("user_id, username, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("username = ? and created_at >= ? and created_at <= ?", username, startTime, endTime).
		Group("user_id, username, model_name, created_at").
		Find(&quotaDatas).Error
	return quotaDatas, err
}

func GetQuotaDataByUserId(userId int, startTime int64, endTime int64, filter QuotaDataFilter) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	err = applyQuotaDataFilter(DB.Table("quota_data"), filter).
		Select("user_id, username, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("user_id = ? and created_at >= ? and created_at <= ?", userId, startTime, endTime).
		Group("user_id, username, model_name, created_at").
		Find(&quotaDatas).Error
	return quotaDatas, err
}

func GetQuotaDataGroupByUser(startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	err = DB.Table("quota_data").
		Select("username, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("created_at >= ? and created_at <= ?", startTime, endTime).
		Group("username, created_at").
		Find(&quotaDatas).Error
	return quotaDatas, err
}

// ModelChannelUsage aggregates one model's (or all models' when modelName is
// empty) quota_data by channel for the model-channel analytics panel. The
// latency/success fields are nil when no request logs exist for that channel
// in the range (e.g. log retention shorter than quota_data).
type ModelChannelUsage struct {
	ChannelId         int      `json:"channel_id"`
	ChannelName       string   `json:"channel_name"`
	TokenUsed         int      `json:"token_used"`
	Count             int      `json:"count"`
	Quota             int      `json:"quota"`
	AvgUseTimeSeconds *float64 `json:"avg_use_time_seconds,omitempty"`
	SuccessRate       *float64 `json:"success_rate,omitempty"`
}

func GetModelChannelUsage(startTime int64, endTime int64, modelName string) ([]ModelChannelUsage, error) {
	var rows []ModelChannelUsage
	query := DB.Table("quota_data").
		Select("channel_id, sum(count) as count, sum(token_used) as token_used, sum(quota) as quota").
		Where("created_at >= ? and created_at <= ?", startTime, endTime).
		Group("channel_id").
		Order("token_used DESC")
	if modelName != "" {
		query = query.Where("model_name = ?", modelName)
	}
	if err := query.Find(&rows).Error; err != nil {
		return nil, err
	}

	channelIds := make([]int, 0, len(rows))
	for _, row := range rows {
		if row.ChannelId > 0 {
			channelIds = append(channelIds, row.ChannelId)
		}
	}
	names, err := channelNamesByIds(channelIds)
	if err != nil {
		return nil, err
	}
	for idx := range rows {
		rows[idx].ChannelName = names[rows[idx].ChannelId]
	}

	attachChannelPerf(rows, startTime, endTime, modelName)
	return rows, nil
}

func channelNamesByIds(ids []int) (map[int]string, error) {
	if len(ids) == 0 {
		return map[int]string{}, nil
	}
	var channels []struct {
		Id   int    `gorm:"column:id"`
		Name string `gorm:"column:name"`
	}
	if err := DB.Table("channels").Select("id, name").Where("id IN ?", ids).Find(&channels).Error; err != nil {
		return nil, err
	}
	names := make(map[int]string, len(channels))
	for _, channel := range channels {
		names[channel.Id] = channel.Name
	}
	return names, nil
}

// attachChannelPerf merges per-channel request-log performance (average use
// time and consume-vs-error success rate) into the usage rows.
func attachChannelPerf(rows []ModelChannelUsage, startTime int64, endTime int64, modelName string) {
	if len(rows) == 0 {
		return
	}
	type perfRow struct {
		ChannelId  int     `gorm:"column:channel_id"`
		Requests   int     `gorm:"column:requests"`
		OkCount    int     `gorm:"column:ok_count"`
		AvgUseTime float64 `gorm:"column:avg_use_time"`
	}
	query := LOG_DB.Table("logs").
		Select("channel_id, count(*) as requests, sum(case when type = ? then 1 else 0 end) as ok_count, avg(use_time) as avg_use_time", LogTypeConsume).
		Where("type IN (?, ?)", LogTypeConsume, LogTypeError).
		Where("created_at >= ? and created_at <= ?", startTime, endTime).
		Group("channel_id")
	if modelName != "" {
		query = query.Where("model_name = ?", modelName)
	}
	var perfRows []perfRow
	if err := query.Find(&perfRows).Error; err != nil {
		common.SysError(common.LogText("failed to query channel performance: %s", err))
		return
	}
	perfByChannel := make(map[int]perfRow, len(perfRows))
	for _, perf := range perfRows {
		perfByChannel[perf.ChannelId] = perf
	}
	for idx := range rows {
		perf, ok := perfByChannel[rows[idx].ChannelId]
		if !ok || perf.Requests <= 0 {
			continue
		}
		avgUseTime := perf.AvgUseTime
		successRate := float64(perf.OkCount) / float64(perf.Requests) * 100
		rows[idx].AvgUseTimeSeconds = &avgUseTime
		rows[idx].SuccessRate = &successRate
	}
}

// PerfFlowRow is one user→model→channel traffic row of the realtime
// performance sankey panel.
type PerfFlowRow struct {
	Username        string `json:"username"`
	ModelName       string `json:"model_name"`
	ChannelId       int    `json:"channel_id"`
	ChannelName     string `json:"channel_name"`
	TokenUsed       int    `json:"token_used"`
	Count           int    `json:"count"`
	CacheReadTokens int64  `json:"cache_read_tokens"`
}

// GetPerfFlowData aggregates quota_data by username/model/channel for the
// realtime performance view. userId > 0 restricts to one user (self view);
// otherwise username narrows admins to one user, empty meaning all users.
func GetPerfFlowData(startTime int64, endTime int64, userId int, username string) ([]PerfFlowRow, error) {
	var rows []PerfFlowRow
	query := DB.Table("quota_data").
		Select("username, model_name, channel_id, sum(count) as count, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens").
		Where("created_at >= ? and created_at <= ?", startTime, endTime).
		Group("username, model_name, channel_id").
		Having("sum(token_used) > 0 or sum(count) > 0")
	if userId > 0 {
		query = query.Where("user_id = ?", userId)
	} else if username != "" {
		query = query.Where("username = ?", username)
	}
	if err := query.Find(&rows).Error; err != nil {
		return nil, err
	}

	channelIds := make([]int, 0, len(rows))
	for _, row := range rows {
		if row.ChannelId > 0 {
			channelIds = append(channelIds, row.ChannelId)
		}
	}
	names, err := channelNamesByIds(channelIds)
	if err != nil {
		return nil, err
	}
	for idx := range rows {
		rows[idx].ChannelName = names[rows[idx].ChannelId]
	}
	return rows, nil
}

func GetAllQuotaDates(startTime int64, endTime int64, username string, filter QuotaDataFilter) (quotaData []*QuotaData, err error) {
	if username != "" {
		return GetQuotaDataByUsername(username, startTime, endTime, filter)
	}
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	// only select model_name, sum(count) as count, sum(quota) as quota, model_name, created_at from quota_data group by model_name, created_at;
	//err = DB.Table("quota_data").Where("created_at >= ? and created_at <= ?", startTime, endTime).Find(&quotaDatas).Error
	err = applyQuotaDataFilter(DB.Table("quota_data"), filter).
		Select("model_name, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens, created_at").
		Where("created_at >= ? and created_at <= ?", startTime, endTime).
		Group("model_name, created_at").Find(&quotaDatas).Error
	return quotaDatas, err
}
