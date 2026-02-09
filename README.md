# Quick DCF

A Chrome extension that displays stock valuation metrics and provides an interactive back-of-envelope DCF (Discounted Cash Flow) calculator -- right from your browser toolbar.

## Features

**Key Metrics at a Glance**

- Market Cap
- Trailing and Forward P/E
- EV/EBITDA
- Free Cash Flow Yield
- Revenue Growth

**Interactive DCF Calculator**

- Adjust growth rate, discount rate (WACC), and terminal growth with real-time sliders
- See intrinsic value vs. current price with upside/downside percentage
- Expandable 10-year projection table with yearly FCF and present values
- Growth rate auto-seeds from the company's historical revenue growth

## Install

**From the Chrome Web Store:**

Install from the [Chrome Web Store](https://chrome.google.com/webstore/detail/quick-dcf/) (link active after approval).

**For development:**

1. Clone this repository
2. Open `chrome://extensions` in Chrome
3. Enable "Developer mode" (top right)
4. Click "Load unpacked" and select the `quick-dcf/` directory
5. Click the extension icon in the toolbar

## How It Works

- **Data source:** Yahoo Finance public API (`query1.finance.yahoo.com`). No API key required. The extension uses cookie + crumb authentication, which is handled automatically.
- **Tech:** Chrome Manifest V3, vanilla JavaScript (single IIFE), no frameworks, no build step, no dependencies.
- **DCF model:** Two-stage model with a 10-year explicit forecast period and Gordon Growth terminal value. Does not subtract net debt (intentional simplification for a back-of-envelope tool).
- **Permissions:** Only `*://*.yahoo.com/*` host permission for fetching financial data. No other permissions requested.

## Screenshots

![Metrics overview](screenshots/store-main.png)

![DCF calculator with projection table](screenshots/store-projection.png)

## Privacy

Quick DCF does not collect, store, transmit, or share any personal data. The extension does not use analytics, tracking, or telemetry.

The only data stored locally (via `localStorage`) is:

- The last searched ticker symbol
- Whether the disclaimer has been accepted

This data never leaves your device.

See [privacy-policy.html](privacy-policy.html) for the full privacy policy.

## Disclaimer

This tool is provided "as is" for informational and educational purposes only. It does not constitute financial advice, investment advice, trading advice, or any other kind of advice, and you should not treat any of its content as such.

The author(s) of this extension make no representations or warranties of any kind, express or implied, about the completeness, accuracy, reliability, or suitability of the information, calculations, or related data. Any reliance you place on such information is strictly at your own risk.

Financial data is sourced from third-party providers and may be delayed, inaccurate, or incomplete. The author(s) are not responsible for any errors or omissions in the data, nor for any losses or damages arising from its use.

The DCF calculations presented are simplified estimates intended for educational exploration only. They should not be used as the sole basis for any investment decision.

By using this extension, you acknowledge that no liability shall attach to the author(s) for any loss, damage, or expense arising from the use of this tool or its data, to the fullest extent permitted by applicable law.

## License

MIT -- see [LICENSE](LICENSE).
