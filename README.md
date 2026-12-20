# WarmConnect

WarmConnect coordinates winter assistance for people and animals. Reporters post resource needs, donors make offers, and volunteers or organisations arrange deliveries. The React frontend uses a Python API with DynamoDB for persistent requests, reservations, and confirmed deliveries.

## Run locally

Use Node 22, Python 3.13, and [DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.DownloadingAndRunning.html).

1. Start DynamoDB Local. From the directory containing the extracted JAR, run `java "-Djava.library.path=./DynamoDBLocal_lib" -jar DynamoDBLocal.jar -sharedDb -dbPath . -port 8091 -disableTelemetry`. The data file in that directory survives a restart.
2. From the repository root, create and populate a local Python environment.

   ```powershell
   py -3.13 -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
   $env:WARMCONNECT_TABLE = 'warmconnect-local'
   .\.venv\Scripts\python.exe -m backend.local --database http://127.0.0.1:8091 --fixtures
   ```
3. In another terminal, run `npm.cmd ci`. To test separate local accounts, set `$env:VITE_WARMCONNECT_LOCAL_AUTH = 'true'`, then run `npm.cmd run dev`. Open [WarmConnect locally](http://127.0.0.1:5173/). Choose a labelled fixture account and complete its profile with your name and city to enter the app. A configured Cognito account can also sign in.
4. Check the backend independently at `http://127.0.0.1:8180/health`. The Vite server proxies `/api` to the local API. The local server binds to loopback and disables Bedrock calls. To use local AI, start the backend with `--ollama-model qwen2.5:3b` and an installed, running Ollama model. See the [assistant guide](docs/assistant-rag.md) for startup and AWS deployment instructions.
5. For a local forecast, set `$env:WARMCONNECT_WEATHER_ENABLED='1'` before starting the API. The backend sends rounded coordinates to Open-Meteo and stores the forecast in DynamoDB. Requests and matching continue with available data if forecasts are unavailable.

## API

| Area | Endpoints |
| --- | --- |
| Requests | `GET /requests`, `GET /requests/nearby`, `GET /requests/{id}`, `POST /requests`, `PATCH /requests/{id}` |
| Coordination | `GET /requests/{id}/coordination`, `POST /requests/{id}/adopt`, `GET /organisations` |
| Offers | `GET /offers`, `POST /offers`, `GET /offers/{id}`, `PATCH /offers/{id}`, `GET /offers/{id}/matches` |
| Contributions | `GET /allocations`, `POST /allocations`, `GET /allocations/{id}`, `PATCH /allocations/{id}` |
| Account | `GET /profile`, `PATCH /profile`, `GET /profile/requests` |
| Discovery and impact | `GET /groups`, `GET /weather`, `GET /offers/nearby`, `GET /impact` |
| Volunteering | `GET /opportunities`, `GET /opportunities/{id}`, `POST /opportunities`, `POST /opportunities/{id}/interest`, `GET /profile/opportunities`, `GET /profile/opportunities/{id}` |
| AI and voice | `POST /ai/extract`, `POST /ai/assistant`, `POST /voice/session` |
| Photos | `POST /media/photos/upload`, `GET /requests/{id}/photo`, `GET /offers/{id}/photo` |
| Chats and rewards | `GET /conversations`, `GET /conversations/{id}`, `POST /conversations/{id}`, `POST /conversations/{id}/read`, `GET /profile/rewards` |
| Health | `GET /health` |

Protected calls use a Cognito bearer access token. Send an `Idempotency-Key` with each write. Reuse the same key and body when retrying that action. The API returns a conflict when an item's available quantity has changed. Review the returned availability before sending a new reservation. Public location responses contain approximate coordinates and locality. Request-specific coordination requires an authorised participant.

## Place search

Type an Indian area, address or landmark and choose a result. WarmConnect uses
Amazon Location Places in Mumbai. Nearby requests and volunteer opportunities
use the selected coordinates for distance filters. The request and donation
forms keep private contact and address details under the existing access rules.

`GET /places/search?q=Sitapura` returns suggestions. `GET /places/details?id=...`
resolves a choice. For live lookups from a local API, run it with your approved
AWS profile and set `AWS_REGION=ap-south-1`. The core Lambda role uses
[`infrastructure/iam/14-places-read.json`](infrastructure/iam/14-places-read.json).
Suggestion calls and selected-place lookups are metered separately. Saved
location details use the AWS Storage pricing tier.

## Deploy to AWS

Follow the [IAM and console guide](docs/aws-iam-console.md) first. Use the approved AWS profile, a Mumbai artifact bucket, and the named CloudFormation execution role. Build and lint locally before creating a change set.

```powershell
py -3.13 infrastructure/build_backend.py
sam validate --lint --template-file infrastructure/template.yaml --region ap-south-1
```

After deployment approval, substitute the account ID, approved AWS profile, and Cognito domain prefix. Keep the Bedrock model consistent with the AI Lambda role's policy.

```powershell
sam deploy --template-file infrastructure/template.yaml --stack-name warmconnect-dev --region ap-south-1 --profile PROFILE --s3-bucket warmconnect-dev-artifacts-ACCOUNT_ID --s3-prefix sam --role-arn arn:aws:iam::ACCOUNT_ID:role/warmconnect-dev-cloudformation --parameter-overrides CognitoDomainPrefix=DOMAIN_PREFIX BedrockModelId=qwen.qwen3-32b-v1:0 --no-execute-changeset
```

Review the change set and execute it only after deployment approval. Deploy the backend stack before publishing the frontend. The Welcome card uses Cognito password authentication directly from the browser. The stack enables this flow on the existing web client and allows its access-token scope on protected API routes. Earlier hosted-login sessions remain supported. In Amplify Hosting, set the variables from [.env.example](.env.example) using the stack outputs and add the [SPA rewrite](infrastructure/amplify-rewrites.json). Set `FrontendOrigin` to the Amplify origin for API CORS and the existing Cognito callback. Verify email registration, sign-in, request creation, partial fulfilment, and the demo organisation with the deployed frontend before sharing its URL.

### Guest demo access

The deployed Welcome screen offers **Continue as Guest User** and **Continue as Guest NGO**. Each entry opens a new two-hour demo session with a completed Jaipur profile, sample requests, donations and a volunteer activity. The NGO entry includes a demo organisation membership. Demo changes stay in the visitor's own dataset, and both roles can exit the demo from the banner. Guest records expire automatically through DynamoDB TTL, and guest photos expire through the media bucket's lifecycle rule.

Deploy the backend with `EnableGuestDemo=true` (the default) and rebuild the Amplify frontend with `VITE_WARMCONNECT_GUEST_AUTH=true` or with that variable unset. Before updating an existing media-enabled stack, apply the lifecycle permissions in [`infrastructure/iam/09-p2-cloudformation-media-bucket.json`](infrastructure/iam/09-p2-cloudformation-media-bucket.json) to its CloudFormation execution role. To disable guest access, set both deployment flags to `false`. To try guest access locally, start the API with `--fixtures` and set `VITE_WARMCONNECT_GUEST_AUTH=true` before starting Vite.

After registration, a seed operator can copy the approved organisation user's **User ID (sub)** from **Cognito → User pools → warmconnect-dev → Users**. The command below previews the seed. Add `--apply` after confirming the account and organisation details.

Set `EnableMedia=true` to enable the private image bucket and set `EnableVoice=true` to enable Amazon Transcribe Streaming. The core Lambda needs the matching permissions from the [IAM guide](docs/aws-iam-console.md). Audio is sent directly to Transcribe during the session. The browser shows the text for review and submits it through the existing application APIs.

```powershell
python -m backend.seed_organisation --profile PROFILE --region ap-south-1 --table warmconnect-dev --organisation-id demo-winter-aid --name 'Demo Winter Aid' --city Jaipur --type 'Community organisation' --cognito-sub COGNITO_SUB
```

## Status

See the [project checklist](docs/progress.md) for verification and remaining work. Keep credentials in configured AWS profiles or roles. The frontend environment contains only public configuration values.

## Test the core workflows

- Start a second local API with a separate table such as `warmconnect-test`, `--fixtures`, and `--port 8181`. Set `$env:WARMCONNECT_TEST_API = 'http://127.0.0.1:8181'` and run `python -m unittest discover -s tests -v`. This exercises concurrent reservations, retries, authorisation, and fulfilment through HTTP.
- Install `playwright` in the local Python environment and use an installed Microsoft Edge. Set `WARMCONNECT_TEST_WEB` to the fixture-enabled Vite URL and run `python check_ui.py`. This visits the existing routes at both viewport widths and verifies a reporter-to-donor delivery across browser sessions. The test creates a labelled local request.
