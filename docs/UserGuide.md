# Worthline User Guide

v0.1.1 · Windows x64 · Local profiles · Dates use Beijing time (UTC+8)

Track balances as they change and review them at month end. The overview and monthly reports use CNY. Crypto portfolios measure performance in USD.

## Starting and upgrading

Unzip the portable edition into its own folder. No Python, Node.js or Excel installation is needed. The Windows binaries are unsigned.

- **Desktop edition** — Double-click `Worthline启动器.exe`. Launch it again to bring the existing window forward. Save your work before closing the window or choosing Exit.
- **Console edition** — Run `Worthline.exe` and keep its console open. Save your edits, then press Ctrl+C in the console to quit.
- **Configured source checkout** — Use the fixed `Worthline启动器.exe` in the project root. It builds from the local files when required. Restart it after updating the source.

The desktop window uses the WebView2 Runtime. If it cannot start, the app opens your default browser. To use the browser explicitly, exit first, then hold Shift while launching the project shortcut or run `Worthline启动器.exe --browser` in the portable desktop folder. The service stops about three seconds after its last tab closes.

**Before upgrading**, each user should create and verify an encrypted backup in Settings → Data & Markets → Data Management. Keep a separate copy and the previous app. Exit before replacing the program. Avoid moving or syncing the live data file during use.

**After upgrading**, sign in with the existing username and password. For a password-only file, choose a username and bind it using the original password. If the app unexpectedly offers to create the first user, check the original storage location and drive connection. Check your accounts, reports and attachments. Create and verify a new backup before making further changes.

Desktop and browser modes share data and backup locations. Sign in separately. Each mode remembers its own language, theme and layout. Find the build date, source revision and build ID in `RELEASE.md`.

**In this version** switch languages at sign-in or in Settings. Add fiat currencies and tokens in Settings → Data & Markets → Currencies. Under Review & Analysis, inspect risks, try scenarios and compare reports. Crypto portfolios still use USD. For a CNY trade, use the trade-date rate or enter the USD amount.

Use Settings → User Guide or the included guides for details. AI Insights shows a local preview before every send. Even ratios reveal financial structure. Check the destination and scope before confirming.

## Getting started

1. Create a local profile with a username and password. Store your credentials safely. There is no online password reset.
2. Start with Personal and the Consolidated view. Add an account in Accounts & Assets or use a template from Data Management. Worthline does not fetch bank or wallet balances.
3. Check assets, debts and missing quotes. At month end, open Review & Analysis → Monthly Review to reconcile balances.
4. Create and verify a separate backup for each profile.

Switch books at the top of the sidebar. The bottom shows your username and app version, with a lock or exit button beside your name. Under Settings, open Data & Markets to manage files, backups, quotes and currencies. The eye icon temporarily masks amounts. Save your work and lock the app before leaving.

## Books, accounts, categories and portfolios

### Book

A book owns accounts. Each account belongs to one book. Consolidated includes the books you select and stores no duplicate accounts. Switching books changes the view.

### Account

An account can represent a bank account, investment position or credit card. Use Accounts & Assets to record its balance or quantity. Select its name to see the owner, category and linked portfolios.

### Category

A category groups accounts and supplies a default calculation rule. Linking it to a portfolio affects all accounts in that category across books.

### Portfolio

Most portfolios track categories across all books, even those outside Consolidated. Crypto portfolios have a separate journal scoped to the selected book. The Education Fund book and portfolio have independent settings. Each holding counts only once toward assets.

## Overview

### Display language

Choose 中文 or EN at sign-in or change Language under Settings. On first use, existing profiles start in Chinese. New installations follow the system language, using English outside Chinese locales. The app remembers your choice locally. User names, account names, custom labels and notes retain their original text.

The change leaves CNY reporting, USD Crypto performance and the Beijing day boundary intact. Native calendar controls and file pickers can follow Windows or the browser.

### Manage books

Open Settings → Manage Books. Lines leading to Consolidated identify included books. Expand a count to see directly owned accounts. Use the switch to change inclusion and the pencil to rename or remove a book.

### Customize layout

On pages with at least two movable sections, use the layout icon on the right of the title bar. Drag a section by its name or use the arrow controls. Select Save layout to keep the order. Keyboard users can focus a handle and press the arrow keys.

### Asset allocation

The category view uses the names from Accounts & Assets. The chart includes positive, priced assets in the current view. Debts, unpriced holdings and zero balances do not take up a share. Scroll the legend for additional categories.

### Available Cash

Unrestricted on-demand balances and confirmed same-day redemptions count as available cash. Restricted balances, earmarked funds and education allocations are excluded. Including earmarked cash in the display leaves net worth unchanged.

Availability adds eligible maturities, receivables and redemptions by the selected date before expenses. The Cash Flow page applies dated receipts and payments.

### Valuation and trends

A missing price leaves the original quantity visible and excludes it from the priced total. Inspect the price, time and source in Markets. The trend distinguishes confirmed reports from estimated closes.

## Accounts & Assets

### Add an account

Choose Add account, select a book and category, then enter the full balance in the original currency or the quantity held. You can create a missing book or category and return to your draft.

### Ownership and linked portfolios

Select an account name to inspect its book, category and linked portfolios. Follow a link to open that view. The account list can search books, accounts, institutions, categories and portfolios.

### Accounts without an institution

Search for No institution or choose the matching suggestion to find nonzero assets without an identified institution. Use the pencil or select a balance in the tree. Leave the amount blank to keep the balance and check date unchanged.

### Edit a category

Select the category on an account or portfolio, then expand Linked accounts to check its scope. Saving portfolio links affects all books. Renaming a category preserves its calculation rule.

### Choose an entry method

Name a new category and indicate what you usually record, such as a balance, a quantity or a valuation. The form shows the corresponding rule. Existing categories keep their entry method.

### Override a calculation rule

Edit an account and expand the individual calculation rule. Choose when the balance is available or restore the category default. Leave the amount blank for a rule-only change. Debts always use Outstanding liability.

### Rename a rule

In Manage categories, select a category and rename the rule. Restriction rules have a separate rename control. Names are shared by all options using the rule. Restore the original name to undo the label change.

### Calculation and spending rules

The calculation rule sets valuation and timing. The restriction decides how much is freely usable. A restricted CNY 10,000 bank balance adds CNY 10,000 to net worth and zero to available cash. An unrestricted seven-day redemption becomes available on day seven.

### Custody and restrictions

Use the Custody or Restrictions tabs in category management. You can also open the corresponding controls from the additional fields in the account editor.

### Education Fund name conflicts

When education allocation is enabled, the built-in restriction uses a reserved name. If an old custom option has the same name, confirm the rule and rename the custom entry. Check restrictions and shares in existing templates.

### Delete a category

Select the category and choose Delete. When accounts still use it, select a compatible destination and confirm the transfer. The category cannot be undeleted. Account balances and confirmed reports remain intact.

### Update a balance

Record the full balance at the check date. For a change from 1,000 to 1,200, enter 1,200. Enter unpaid debt as a positive amount and use zero after repayment. A blank amount lets you update details only.

### Correct a balance record

Open an account’s history. Use the pencil to correct the date, amount, quantity or note. Deletion requires confirmation and creates a protective backup in a real profile. Keep at least one balance record. A system closure record cannot be edited or removed.

On a given day, the last entry takes precedence. Editing an older entry preserves that order. If the destination date already has a record, edit it directly. Confirmed reports and attachments stay intact.

### Concurrent edits

If another tab saved this account, inspect its changes. Merge independent changes or choose which value to keep for a conflicting field. Save the merged form to apply your choices.

### Tree view

Totals follow the active filters. Select an amount to update the full balance. Check its unit, particularly for foreign currencies and previously converted values.

### Crypto accounts

Use the same alias for the same wallet. Enter either a combined fiat valuation or separate token quantities. Portfolio reconciliation needs token quantities. Check issuers for identical tickers. Keep private keys, recovery phrases, full addresses and login credentials out of the app.

### Attachments

Open an account to add a trusted PDF, JPG or PNG. Limits are 4 MB per file and 24 MB in total. Files are encrypted with the profile. Look under historical attachments in Data Management after deleting an account. Copies saved separately are unencrypted.

## Cash Flow

### Forecast and schedule

The forecast starts from available cash. It applies receipts and payments by date for 30 or 90 days. Check the low point, closing balance and shortfall. Overdue payments are due today. Review excluded items for missing dates, unconfirmed receipts or missing quotes.

### Add a plan

Enter a future item in CNY as a positive amount with at most two decimals. Select income for expected receipts. In Consolidated, select an owning book. Avoid repeating an amount already recorded as a receivable or liability.

### Edit or cancel a plan

Use the pencil to change the date, amount or direction. Cancel a plan to remove it from the forecast. The other plans list holds canceled, completed and out-of-window items. Restore or reschedule as needed. Overdue income awaits review.

## Calculation rules

### Choosing a rule

Choose the category first, then confirm the actual terms of access. Two investments in the same category may use different redemption or holding-value rules. Select the information icon for a worked example.

### Immediately available

Withdrawable today and included in cash. Only the unrestricted portion counts toward available cash. Allocate 20% of CNY 10,000 to education and CNY 8,000 remains available.

### Available at maturity

Available on the maturity date. A nonrenewing deposit due in 45 days counts in the 90-day and longer windows. Missing dates, overdue deposits and automatic renewals are excluded.

### Available on redemption

Enter zero explicitly for same-day access. Other confirmed redemption periods count from the corresponding day. A blank or unconfirmed legacy zero counts only toward asset value.

### Holding value

Included in assets and excluded from available funds. Enter only your own share of an investment, business or collection. Use either total fiat value or token quantity for digital assets.

### Expected proceeds

Only confirmed receipts count as available. Enter a due date and check the confirmation. Uncertain, overdue and undated amounts remain on the balance sheet.

### Outstanding liability

Subtracts the unpaid amount from net worth. Enter positive amounts for cards, loans and payables. Enter zero when paid. The cash forecast applies dated payments separately.

### Unrestricted

Availability follows the asset’s timing rule. CNY 1,000 on demand and CNY 2,000 redeemable in seven days give CNY 1,000 available today and CNY 3,000 by day seven.

### Restricted use

Excluded from cash and available funds. A frozen CNY 5,000 balance remains an asset, including when displaying earmarked cash.

### Earmarked

Immediate amounts count only when earmarked cash is included. Reserving CNY 2,000 for travel keeps it in assets and out of freely available funds.

### Education fund allocation

Assigns the full amount to the education book. The original book still shows the asset and consolidation counts it once. For a partial share, use the unrestricted option and enter the percentage. Portfolio links are separate.

## Portfolios

### Add or edit a portfolio

Choose a type and a name. Notes are optional. Open a portfolio by selecting its title or using the page filter. The back arrow returns to all portfolios. Use the layout icon to reorder the cards.

### Portfolio types

An account summary totals a selection of categories. Goals compare their value with milestones. Budget and spending tracks monthly entries. Investments and receipts tracks amounts per account. Crypto uses its own journal for positions and USD performance.

### Scope

Category-based portfolios include active accounts across all books, even outside Consolidated. Each account contributes its full amount. Portfolios can overlap, so their totals should not be added.

### Visibility and removal

Use the portfolio editor to choose fields and rename metrics. Reset restores the type’s default metrics. Additional text or number fields are for display only. Review the removal dialog before deleting a portfolio.

### Crypto

Open the portfolio to see holdings and trades. The summary shows current value, net investment including opening cost and total profit or loss in USD. Select a figure for details. The journal keeps the actual currencies and quantities traded.

Use the pencil to edit the portfolio name, reconciliation accounts and local tokens. Create another Crypto portfolio to keep a separate journal. Trades follow the current book and Consolidated includes only selected books.

### Trades and transfers

Record a trade or choose an opening position, a transfer between your wallets, an external deposit or withdrawal, or a reward. Optional fields include a fee, route and note. Use aliases and keep credentials out of these fields.

Expand a row to inspect its conversion source and edit or delete it. Corrections recalculate later costs. To move a row, edit its book or portfolio. Register any required local tokens in the destination first.

### Import Crypto trades

Use the import icon next to the new trade action. Choose the book and an XLSX, UTF-8 CSV or TSV file. Use plain values with headers in the first row. Select separate buy and sell columns or trading pair format and check the field mapping. The maximum is 5 MB and 2,000 trades across sheets.

Check time zones, ordering and possible duplicates. Resolve mixed rows using the actual tokens or split supported rows before saving. Check the preview totals against the source file.

### Local tokens

Add a token in the portfolio editor with an optional USD price. A local price is for current value only and becomes stale on the next day. Verify or update it before reusing it. To use a token in asset accounts and Markets, review its identity and promote it under Currencies.

Changing today’s quote does not backfill earlier trades. For a missing historical amount, supply a supported USD transaction total. A symbol still in use cannot simply be removed.

### Stablecoin estimates

Without a conversion source, the journal can estimate the USD amount of a trade involving USDT or USDC at one USD per unit. The approximation sign identifies estimates. Filter the trades to check them. The rule does not set market prices for holdings or other stablecoins.

A swap between these two tokens uses only the sold quantity. A fee paid in a stablecoin does not provide a value for the entire trade.

### Cost and profit

Net investment equals opening cost plus contributions less receipts. Total profit or loss equals current value less net investment. Opening cost of USD 600, contributions of USD 300 and receipts of USD 100 leave USD 800 invested. A value of USD 950 gives a gain of USD 150.

Use the actual USD leg or enter the USD total. Otherwise the journal looks for the trade date’s rates or token prices. Check the conversion source and fees before relying on cost figures.

### Reconciliation and long-term trends

Select a token to see average cost, price, realized gain, weight and remaining cost. A difference is the journal quantity less the quantity in linked accounts. Compare opening quantities, trades and fees. Combined fiat accounts cannot supply individual token quantities.

### Money-weighted performance

Portfolio details compare token contributions, costs, prices, fees and weights. Switch the history metric to examine cumulative contributions, withdrawals, realized and unrealized results. XIRR uses actual dates and a 365-day year. Opening cost and outside contributions are outflows. Receipts and ending holdings are inflows.

Swaps and transfers between your own wallets do not create extra contributions. The app withholds XIRR if quantities conflict, required costs or dates are missing, a stablecoin estimate or stale price is involved, or a single reliable annualized result cannot be established. Stablecoin weights use market value. Marking a new token as stable never authorizes an assumed USD price.

### Goals

Set a target or milestones. Current value comes from the linked categories. To track only selected education assets, assign a specific category and link it to the goal.

### Sports card budget and spending

Open Sports Cards to see your collection’s value and monthly entries. Enter the full monthly budget and spending. Total overspend is the sum of monthly overruns plus the base adjustment, floored at zero. Set the adjustment to zero to clear it. Budget entries and asset valuations are independent.

### Store equity and receipts

Record new contributions, amounts received or the current value of your stake. Receipts may include returned principal and dividends. Only an entered valuation updates the equity account. Record actual cash separately.

Initial totals become the starting values once you add dated entries. The trailing 12 months include dated receipts after the same day last year through today. Undated starting amounts are excluded. Remaining capital is contributions less receipts, floored at zero. Recovery is receipts divided by contributions and may exceed 100%. Total economic gain includes the current stake plus receipts less contributions. Enter the value of your own stake without applying your ownership share a second time.

## Monthly Review

### Review dates

Open Monthly Review on the last day of the month or choose an earlier month. Between reviews, update balances in Accounts & Assets.

### Paste balances

Paste a column of numbers in the displayed order. Enter moves to the next row. Shift+Enter moves back. Filters preserve entries on hidden rows.

### Drafts and confirmation

Saving a draft leaves balances unchanged. Preview the review and check the amounts before confirming. A blank row carries its reference value into a full confirmation. Use zero to clear a balance. Completed months open their reports.

### Historical accounts

When completing an earlier month, inspect which reports include closed accounts and any allocated shares. Removed books no longer get their own report. Accounts outside every report need no price. Active books outside Consolidated still receive their own reports.

### Monthly comparison

Compare original amounts or quantities with the previous month end. Changes at the threshold and transitions from zero are highlighted. Save a draft or update balances before recording a major change.

## Asset Analysis

### Valuation

Current market quotes are the default. Valid manual overrides take priority. Fixed exchange rates and confirmed reports are comparisons only. Enter CNY per unit of foreign currency or leave it blank to use the current price. Token prices stay in USD.

### Balance sheet ratios

Select a metric to inspect its numerator, denominator and contributing accounts. Debt, available cash, restricted amounts and illiquid assets are compared with assets. Cash coverage uses total debt. Short-term coverage compares available funds with liabilities due by the selected date. Missing inputs or a zero denominator can make a rate unavailable.

The default horizon is 30 days. Choose 7, 90, 180 or 365 days to change it. Liabilities without a due date are excluded from scheduled repayments. Set upper limits for concentration and debt ratios or lower limits for cash and coverage in each book. These measures overlap.

### Structure and risk

Check the largest and top three accounts and institutions, plus the leading category, currency and token. Choose different row and column dimensions in the cross-tab and select a filled cell or total to see the accounts. Net foreign currency exposure nets liabilities against assets in each denomination. A brokerage account’s reporting currency cannot identify the currencies of its underlying investments.

### Time to cash

Today and the 7, 30, 90, 180 and 365 day windows are cumulative. Do not add them. After removing restricted and earmarked amounts, the app separates immediate funds, confirmed maturities and optional redemptions. Assets requiring a sale, uncertain dates, longer maturities and missing prices appear separately.

### Scenarios

Simulate a change in all Crypto holdings, one token, an exchange rate or one asset account. You can also make an institution temporarily unavailable. Compare net worth, cash and the affected accounts. The calculation runs locally and leaves balances, plans, quotes and reports untouched.

An account-specific price change overrides a token change, which overrides the broad Crypto change. One currency adjustment then applies. A 30% price fall and a 10% rise in USD/CNY leave 77% of the original CNY value. Unavailable funds reduce spending capacity without writing down the asset. Supply missing quotes first.

### Emergency cash

Enter an extra payment and date. You can delay planned income, repay a liability early or include optional redemptions. Check the lowest projected balance, the first shortfall and the additional funding needed. Funding is based on the most negative balance. It does not add shortfalls across days.

### Distribution

Shares use priced assets and exclude liabilities. Restrictions split allocated shares into their own group. Expand each group for its contribution or select an account for the full balance. Institutions with no name are excluded from the largest institution ranking.

Use institution, region, denomination, custody, liquidity or restriction as the grouping. Onshore, Offshore and Others also recognize earlier Chinese labels. Check the default institution alert threshold in valuation settings.

### Data checks

Use the detail shortcuts to inspect missing institutions, overdue checks, quotes, plans or recent reports. Select an action to fix the underlying record. This works without AI. Review reminders include nonzero accounts unchecked for at least 45 days. Unchecked this month can also include debts and zero balances.

The balance change alert defaults to 20% in original currency or quantity. The app flags a move from zero separately. Checks never modify an account automatically.

## Historical Analysis

### Trends and allocation changes

Each month uses its latest confirmed month-end report. Compare assets, net worth, debt, cash, liquidity, peaks and drawdowns. Explore weights and percentage-point changes by category, denomination, region, institution, liquidity or portfolio. Missing months stay blank. A change or unknown consolidation scope starts a separate segment.

Comparable runs of 3, 6 and 12 reports unlock period reviews. A complete calendar year enables an annual review. The full-year change also requires the previous December. Historical portfolio weights rely on the category links saved in the report. Missing links are never inferred from current settings. Portfolios may overlap.

### Allocation targets

Set a target and lower and upper bounds per asset category for the current book. Deviations are percentage points. Total targets may be below 100%. A deviation produces a local indicator and never triggers a trade.

### Reports and versions

Open, compare or print a confirmed report. Include previous versions to see earlier revisions. The saved figures and original labels remain available after everyday corrections. A missing base month leaves a comparison unavailable.

### Change attribution

Choose two reports for one book. The waterfall separates market and exchange rate effects on opening positions, scope adjustments and unexplained amounts. Inspect account, category and currency rankings. Compare the independent major changes journal with the unexplained amount to investigate differences. An increase in net worth does not establish an investment return.

## Major Changes

### Independent journal

Record significant income, expenses or transfers with positive amounts. Internal changes are listed separately. Edit with the pencil or void an entry to exclude it from totals and keep the record.

### Update actual holdings

The journal explains changes. To change reported assets, update the full balances in Accounts & Assets or use Monthly Review.

## AI Insights

### AI settings

Open the settings icon in AI Insights. Choose OpenAI, DeepSeek or a custom service. Enter the key and request the model list or type a model ID. Test the connection before saving. The model list and connection test send no book data. A test sends a fixed request and may incur provider charges.

### OpenAI connections

Check network access, model permissions, API credit and the key. The OpenAI connection can use a configured Windows manual proxy or the HTTPS_PROXY and ALL_PROXY environment settings, with NO_PROXY exceptions. A failed request does not automatically retry or switch models.

### Custom service

Choose a compatible Chat Completions or Responses endpoint. Remote services require HTTPS. A local loopback service such as http://127.0.0.1:11434/v1 can work without a key if it accepts unauthenticated requests.

### Generate a report

Choose the book, provider, disclosure mode and number of reports. Preview the destination, model, date, numerical summary and instructions locally. Confirm each request individually. Canceling leaves the summary on your device. Changes to the book, quotes or settings require a new preview. Demo data cannot be sent.

The report requests the current interface language. By default it includes up to six recent confirmed reports. You can omit history or select up to twelve for that one request. Check interpretations against the original reports.

### Optional analysis

You can explicitly include structure and risk measures or your latest simulation. Both start off. Scenario results contain summaries and anonymous impact ranks. Account names, institution names and transaction rows are excluded. The app recomputes numerical inputs locally. Preview again after changes or a language switch.

### Report history

Successful reports are saved in the encrypted profile by book. Select an older report to view, copy or delete it locally. Reports from a removed book remain accessible in Consolidated. That book no longer has live detail links.

### Find details

Use underlined terms and the More details menu to inspect current accounts, plans, quotes or reports. Corrections update the linked details and leave the original answer intact. Links are resolved locally.

### Ratios and amounts

Ratios only sets current assets to 100. When assets are zero, the base is total debt. Current, historical and projected amounts use the same base. Amounts and ratios shares CNY aggregates. Even ratios reveal financial structure, dates, groupings and counts. Use a provider you trust.

### Credentials and profiles

Settings and keys are stored separately for each local user. They are excluded from backups and spreadsheets. Reconfigure them when changing computers or restoring to a new profile. Select the provider and clear its saved key to remove it.

## Data management and security

### Live file and backup

The .wlv file contains the active profile. An encrypted .wlb backup covers that user’s books, portfolios, currency catalog, entries, budgets, reports, AI answers and attachments. Create and verify a separate backup for each user before moving to a new computer.

### Historical attachments

In Data Management, search by file name, account or institution. Filter by original book, account, date or report references. Select deleted accounts to find originals even when no report links to them. Check the destination before saving an unencrypted copy.

### Switch users

Usernames are case sensitive. Each profile has separate data. Only one user can be signed in for a given data directory at a time. Save your work and open Settings → Data & Markets → Data Management. Under Data storage & security, select Switch user to sign in or create another profile. Other tabs also sign out.

### Move the live file

In storage settings, select Change beside the data path and choose an existing local folder. Enter your sign-in password to confirm the move. The automatic backup location is a separate setting.

### Automatic backup location

Change the folder under Backup and restore. Saving creates and verifies a copy in the new location. Existing copies stay in place. The folder is also the default destination for manual backups.

### Backup schedule

The default daily rolling option updates one copy throughout the day. Other options keep a copy per save or the first copy per hour, day, week or month. You can still back up manually when automatic backups are off.

Each profile keeps the latest 30 automatic copies in its current folder. This limit excludes manual backups and copies made to protect important operations. Keep a verified copy on a separate device.

### Backup and restore

In Settings → Data & Markets → Data Management, create a backup and save the .wlb file. It uses your current password unless you specify a separate password. Choose a different folder, desktop Save As or a browser download without changing the automatic destination.

Check that the file was saved, then verify it. Only the latest manual backup counts toward the 30-day reminder. Store the username and backup password separately from the file.

### Verify or restore

Use the verification action to check counts and historical values without replacing your data. Restoring from Data Management replaces the current profile’s data and keeps its sign-in password. Restoring at sign-in creates a new profile with the backup password. Type RESTORE only after you have checked the destination.

To test recovery, create a separate copy at sign-in. Enter the original username and backup password, then choose an unused username for the copy. For a password-only file, leave the original username blank. Create and verify a fresh backup after renaming a restored profile.

### Storage and security

The default inactivity lock is 15 minutes. Options include 5, 10, 15, 30 and 60 minutes. Save your edits before locking. A live file has a 96 MB limit. Check the storage path and backup identifier here.

### Spreadsheet updates

For existing accounts, edit only the yellow column D with the new full balance or quantity. Blank and unchanged rows are skipped. Zero clears the balance. Review differences before applying. Chinese and English templates work in either interface.

Templates use your current language. Keep sheet names, headings and hidden reference columns intact. Custom labels retain their original spelling. Download a fresh template after changing account details. Use the Crypto portfolio import for trade history.

### Valuation exports

Excel includes holdings and related activity for the selected view. CSV contains holdings. Both are unencrypted. Use an encrypted backup to transfer the entire profile.

## Markets

### Quotes and missing prices

Dates and times use Beijing time. Inspect delayed prices and enter a manual price with its source if necessary. An override applies for its stated dates. Confirmed reports retain their original quotes. Stablecoin fallback estimates apply only to supported journal transactions.

### Historical prices

Select a date in historical prices. Foreign exchange uses a reference value on or before that date. For tokens, the app looks back up to six hours from 23:59:59 Beijing time.

With holdings present, the app tries to fill the last seven days of estimates. A backdated correction recalculates existing estimates up to the next balance check, using each day’s effective quotes. Manual quotes take priority while valid. Missing prices leave gaps that can be filled once reliable data is available. Confirmed reports stay unchanged.

### Market privacy

The base request covers a fixed list. Network-enabled additions send public currency or project identifiers. The service can infer which instruments interest you. Account details and quantities stay local. Offline mode disables network quotes.

## Currencies

### Add fiat or Crypto

Choose from the fiat list or local token suggestions, search a public source or create a custom code and name. Fiat quotes use CNY per unit. Tokens use USD per token and need USD/CNY for CNY valuation.

New entries start with manual pricing. Enable online quotes explicitly to request a supported currency or token. Fiat additions use Frankfurter reference rates. Extra tokens use CoinGecko project IDs for DefiLlama quotes. Search sends your search term. Neither the availability nor freshness of every quote is guaranteed.

### Identical tickers

Use a unique code per profile. Check issuer, contract and pricing identifier. Disabling hides a currency from new selections while keeping existing positions, trades, saved quotes and reports available. You can still edit a trade in its original currency. CNY and USD are required.

### Promote portfolio tokens

Choose the portfolios whose tokens have the same identity. Use different codes for distinct assets. Trades stay in their portfolios and refer to the new global code. When old prices differ, choose which price and date to keep.

## Troubleshooting

- Save your work before switching users or closing the app. If an unsaved edit warning appears, cancel to continue.
- If the window cannot initialize, restart in browser mode. Use the local address shown by the launcher when the default port is in use.
- If a newer build is waiting, save and close the older instance. For the console edition, stop it with Ctrl+C.
- To work offline, run `.\Worthline启动器.exe --offline` or `.\Worthline.exe --offline` in PowerShell in the application folder.
- If the normal location unexpectedly opens an empty setup screen, check the drive and original data path before creating a profile.
