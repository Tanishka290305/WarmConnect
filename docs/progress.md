# WarmConnect implementation status

| Priority | Work | State |
| --- | --- | --- |
| P0 | Current-location address lookup | Corrected the unsupported Photon reverse parameter, added a bounded retry for network and server failures, and normalised dropdown names. Verified the live button with simulated GPS at the reported coordinates and real Photon responses. Regression checks cover transient failure and manual entry recovery. Full local browser workflow passed. Published in Amplify job 7 |
| P0 | Latest teammate release through `c91ef61` and city navigation correction | Deployed to Mumbai. Amplify job 6 succeeded. All 25 backend tests and the local browser workflow passed. Public browser checks verified city navigation, request and donation pages, assistant page, sign-in controls and mobile layout. AI table reads were verified through the existing scoped `WarmConnectDevAssistantRead` role policy. Individual and NGO retrieval passed direct live Lambda checks. The city correction and its browser test update are included in the repository |
| P0 | Implementation PDF and existing frontend review | Complete |
| P0 | Python API, DynamoDB records, request and offer workflows, matching, reservations, fulfilment | Verified against DynamoDB Local. Concurrent reservations, partial confirmations, idempotency, rollback, and private coordination passed |
| P0 | General food requests can match food offers with descriptive item names | Verified matching, allocation, and dietary restrictions against DynamoDB Local. Deployed to Mumbai and verified the live Lambda package and API health |
| P0 | Guest browsing, core frontend and NGO operations | User confirmed hosted signup. Isolated browser accounts passed Cognito sign-in, protected profiles, report and donation submission, pledge, delivery confirmation, sign-out, and re-sign-in. NGO workflows also passed locally |
| P0 | English, Hindi, and Hinglish extraction | An English sample passed through the deployed Lambda and Bedrock. Live Hindi and Hinglish validation is pending |
| P0 | AWS infrastructure and hosting | Core stack and Amplify deployed in Mumbai. [Hosted WarmConnect](https://main.d3dwk37an9kyvy.amplifyapp.com/). Automatic GitHub builds remain a separate setup step |
| P1 | Geographic grouping, weather priority, interactive map, impact, volunteering | Verified locally through API and browser. Live Open-Meteo call verified |
| P2 | Conversational assistant | Bedrock integration and local response validation implemented. Live multilingual quality remains to be verified |
| P2 | Private image uploads and retrieval (required) | Verified on the hosted site. The reporter could upload and retrieve a request image, an unrelated account was denied, a donor could retrieve it after pledging, and the owner could retrieve a donation image |
| P2 | Microphone dictation (required) | Amazon Transcribe Streaming deployed. Live browser tests transcribed synthetic English speech in English and Hindi + English modes, populated the report field, and submitted the resulting report. WarmConnect stores no original recordings |
| P2 | Messages, rewards, and certificates | Verified locally across separate browser sessions, including the downloadable PDF. Open chat threads refresh every four seconds |

Local fixtures provide separate reporter, donor, and organisation identities for development. They are unavailable in the Lambda deployment.

## Image and voice configuration

- **Private images.** The `warmconnect-dev-media-029006056590` bucket uses SSE-S3 encryption and blocks public access. The core Lambda role has `s3:PutObject` and `s3:GetObject` under `photos/*`. The application issues short-lived URLs signed for the Mumbai S3 endpoint. Mumbai S3 Standard lists $0.025 per GB-month, $0.005 per 1,000 writes, and $0.004 per 10,000 reads. Data transfer is billed separately where applicable. [AWS Mumbai S3 price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/ap-south-1/index.json)
- **Voice dictation.** The existing backend authorizes a short-lived Amazon Transcribe Streaming WebSocket for signed-in users. The browser streams microphone audio and shows editable text to submit through the existing APIs. WarmConnect saves no original recordings and requires no audio bucket. The core Lambda role has `transcribe:StartStreamTranscriptionWebSocket` with `aws:RequestedRegion` restricted to `ap-south-1`. Mumbai lists $0.0001667 per streamed second, about $1 per 100 minutes before credits and taxes. [Streaming permissions](https://docs.aws.amazon.com/transcribe/latest/dg/streaming-setting-up.html) · [AWS Mumbai Transcribe price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/transcribe/current/ap-south-1/index.json)
