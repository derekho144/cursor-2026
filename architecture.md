# JD SYS 架構

本次沿用現有 React／TypeScript／Vite、tRPC、Drizzle／MySQL、Node 架構及管理介面的樣式，不改登入、報價 PDF 或 hosting。前端與後端沿用現有同源路由；managed dev port3000，Dockerfile production readiness /api/health。

## 定價

`shared/pricingEngine.ts` 保存帶版本的確定性基準規則、跨階梯總額底線及保守同類成交修正；郵件 AI 只解析需求，確定性後處理及最終項目總額負責價格。`server/pricingLearning.ts` 使用經質量校驗、扣除折扣的攝影費，同一組保留樣本產生統計及信心，排除自身及未來資料。逐項建議與主建議共用同一 eligible／scope／confidence，免費項目不能被重新收費。

## 預測與驗證

新增 `pricing_predictions` 保存新報價開單時的不可變版本、範圍 fingerprint、基準／建議攝影淨額、時間點及樣本 IDs。預測服務與 quotes／email draft 建立路徑整合，不在 GET 建議或讀取頁面時偷偷寫入。新表使用可重複執行的獨立 additive migration；沒有啟動期 DDL，也不回填舊單預測。驗證 API 對照後續 accepted／rejected、淨額及既有真實成本；範圍改變、沒有預測或成本未知清楚標示，不能冒充新單成績。介面保留現有版面，加入基準、隔離資料及新單驗證卡片。

## 安全與來源

Managed MySQL 在開發及正式環境共用，測試寫入只在隔離 MySQL-compatible engine或回滾交易內執行。來源先保存 GitHub main，再 normal fast-forward managed checkpoint／auto-publish；不改 remote 或重寫 history，不把 production origin 切至 Railway。
