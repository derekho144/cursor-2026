# JD SYS 報價條款需求

本次修改沿用現有報價版面及三項基本 TERMS & CONDITIONS。只為產品攝影（product）及珠寶攝影（jewelry）的報價單新增以下中英文條款：

如最終實際拍攝的產品數量少於本報價單所列數量，收費仍以本報價單所列總額為準，不因拍攝數量減少而扣減。

If the final number of products photographed is fewer than the quantity specified in this quotation, the quoted total fee shall remain payable in full. No reduction in fees shall apply due to a lower shooting quantity.

下載／列印報價 PDF 與郵件附件 PDF 使用相同條款來源。其他服務類別及收據保持原有條款。保留所有既有報價資料、金額、狀態、簽署及既有資料表結構，不寄送任何測試郵件。

來源遵循 derekho144/cursor-2026 main，再保存 Manus checkpoint。jdsys.biz 及 www.jdsys.biz 只使用 Manus managed hosting／proxy，不修改 hosting 或 DNS 指向。發佈後以 HTTPS 核對 jdsys.biz、www.jdsys.biz、jdsys.manus.space。

## 定價學習

採用「固定基準價＋同類成交修正＋新單驗證」。固定價沿用現有規則，明確分開攝影費與附加項目；數量增加不得因跨階梯而令總額下降。沒有足夠同類可靠成交時，只顯示基準與人工覆核提示，不宣稱已經學得準。未知成本不得虛構，毛利只用真實已記錄項目成本計算。

修正已確認的資料校驗、時數／人手／張數抽取、折扣淨額、統計樣本及信心門檻問題。錯誤分類、免費／未選項目、矛盾範圍及未來資料不得污染价格學習；歷史單據只標記待覆核，不憑推測改寫。編輯報價時排除自身。主價格、逐項建議、郵件 AI 與草稿採用共用確定性規則及一致項目總額；不得把舊範圍或不足信心的建議套到新範圍，也不得恢復已豁免費用。

新增不可變價格預測記錄，在新報價未接受／拒絕前保存當時版本、輸入範圍、樣本及基準／建議價格。只用這些新單的後續結果驗證，不補寫歷史預測當作驗證成績。範圍改變的報價另行標記。定價頁分開顯示基本欄位完整率、隔離資料與新單驗證，量度價格偏差、接受率及可核實毛利。在累積足夠新單前不得宣稱改善已被證明。

## 修改及驗證邊界

Managed 開發與正式資料庫共享，有實際寫入的測試必須隔離或回滾，不在正式資料造假單。新增預測資料表採非破壞性、可重複執行的明確遷移，不刪改舊表，不在讀取 API 或啟動時執行 DDL。修改後驗證自動測試、TypeScript、build 及實際相關頁面操作。GitHub main 保存本次業務修改，再正常 checkpoint／auto-publish，保留既有 managed 功能差異；部署後三域 HTTPS 200，body 不含 railway.app。
