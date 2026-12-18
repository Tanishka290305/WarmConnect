# WarmConnect AWS access setup

These policies target the `warmconnect-dev` stack in **Asia Pacific (Mumbai)** (`ap-south-1`). They cover the P0 backend and static frontend. The P2 policies are separate because photos, voice, certificates, and real-time messaging come later. Granting the IAM policies and deploying resources are separate steps. Stop after step 4 if deployment approval is pending.

## 1. Fill in the JSON

1. Sign in to AWS with an identity that is allowed to manage IAM for this account. In the top-right account menu, find your **12-digit account ID**. Choose **Asia Pacific (Mumbai)** in the region menu for Cognito, S3, CloudFormation, and Amplify.
2. Open the JSON files in [infrastructure/iam](../infrastructure/iam/). Replace every `ACCOUNT_ID` with your account ID in the copies you paste into the console.
3. Use `qwen.qwen3-32b-v1:0` for `BEDROCK_MODEL_ID` in `04-ai-lambda-role.json` and use the same value for the stack's Bedrock model parameter. The model catalogue and availability API reported this in-region, on-demand model as authorised and available in Mumbai. A live multilingual inference test is pending. If the model changes, update the AI policy and stack parameter together.
4. Leave `AMPLIFY_APP_ID` and `COGNITO_USER_POOL_ID` for the later steps. AWS assigns these when the corresponding resources exist.

## 2. Create the P0 permission policies

For each policy below, open **IAM → Policies → Create policy → JSON**. Replace the editor contents with the listed JSON, select **Next**, enter the exact name in the first column, and select **Create policy**. The trust files are used in the next step.

| IAM policy name | JSON file | Attach to |
| --- | --- | --- |
| `WarmConnectDevDeploy` | [01-deployer.json](../infrastructure/iam/01-deployer.json) | Existing developer deploy identity or the dedicated IAM Identity Center permission set |
| `WarmConnectDevCloudFormation` | [02-cloudformation-role.json](../infrastructure/iam/02-cloudformation-role.json) | `warmconnect-dev-cloudformation` |
| `WarmConnectDevCore` | [03-core-lambda-role.json](../infrastructure/iam/03-core-lambda-role.json) | `warmconnect-dev-core` |
| `WarmConnectDevAI` | [04-ai-lambda-role.json](../infrastructure/iam/04-ai-lambda-role.json) | `warmconnect-dev-ai` |

The deploy permission can package files under the project's S3 `sam/` prefix and create, inspect, and execute change sets for the named stack. The CloudFormation role can manage the Lambda functions, HTTP API, DynamoDB table, Cognito pool and app client, and project log groups. Its service-side delete actions support CloudFormation rollback and replacements. The core Lambda can read or transactionally write the project table and publish its own logs. The AI Lambda can invoke the selected model and publish its own logs.

The HTTP API configuration uses generated API and route IDs. The initial CloudFormation policy scopes API creation by name, with management access to Mumbai API Gateway V2 API resources under `/apis/*`. An administrator with other existing APIs can tighten that ARN to the WarmConnect API ID after the initial deployment. [API Gateway V2 permissions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_apigatewayv2.html)

## 3. Create the three service roles

For each row, open **IAM → Roles → Create role**. Under **Trusted entity type**, choose **Custom trust policy**, paste the specified trust JSON, then select **Next**. Search for and select the corresponding permission policy. Continue to the review page, enter the exact role name, then select **Create role**. Keep the default role path `/`.

| Role name | Trust JSON | Permission policy |
| --- | --- | --- |
| `warmconnect-dev-cloudformation` | [trust-cloudformation.json](../infrastructure/iam/trust-cloudformation.json) | `WarmConnectDevCloudFormation` |
| `warmconnect-dev-core` | [trust-lambda.json](../infrastructure/iam/trust-lambda.json) | `WarmConnectDevCore` |
| `warmconnect-dev-ai` | [trust-lambda.json](../infrastructure/iam/trust-lambda.json) | `WarmConnectDevAI` |

CloudFormation can pass only the two named Lambda roles to Lambda. The developer policy can pass only the named CloudFormation role to CloudFormation. Share the CloudFormation stack name and the local profile name when the policies are ready. Credentials stay in AWS or on the workstation. [AWS CloudFormation service roles](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-iam-servicerole.html)

The read-only AWS check found `AWSServiceRoleForAPIGateway` in this account. For a fresh account where that role is absent, an administrator can approve one-time creation by temporarily attaching [11-one-time-apigateway-service-role.json](../infrastructure/iam/11-one-time-apigateway-service-role.json) to the CloudFormation role. Remove that permission after the service-linked role exists. [API Gateway service-linked role](https://docs.aws.amazon.com/apigateway/latest/developerguide/using-service-linked-roles.html)

## 4. Attach the deploy policy to the existing sign-in

- **With the current IAM user.** Open **IAM → Users**, select the user used by the local `default` profile, open **Permissions → Add permissions → Attach policies directly**, select `WarmConnectDevDeploy`, and select **Add permissions**. Keep using the existing local profile.
- **With IAM Identity Center.** Open **IAM Identity Center → Permission sets → Create permission set → Custom permission set**. Under **Customer managed policies**, reference `WarmConnectDevDeploy` with path `/`. Name the permission set `WarmConnectDevDeploy`. Open **AWS accounts**, select the target account, then use **Assign users or groups** to assign the permission set to the developer. On the workstation, run `aws configure sso --profile warmconnect-deploy` and follow the browser prompts. Afterwards run `aws sso login --profile warmconnect-deploy`. [AWS CLI SSO guide](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html)

## 5. After deployment approval, prepare the build bucket and hosting

1. In Mumbai open **S3 → Create bucket → General purpose**. Enter `warmconnect-dev-artifacts-ACCOUNT_ID` using your real account ID. Keep **Block all public access** enabled, **Bucket owner enforced**, and the default **SSE-S3** encryption. Create the bucket. SAM will upload under `sam/` and use the CloudFormation service role. [AWS SAM deploy options](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-cli-command-reference-sam-deploy.html)
2. A GitHub repository owner with Amplify access opens **Amplify → New app → Host web app → GitHub** and authorises the Amplify GitHub App for the WarmConnect repository only. Choose the approved branch when its integrated changes are available on GitHub. Use a static **Web** app and the repository build settings. The account administrator can perform the one-time setup. [Amplify GitHub setup](https://docs.aws.amazon.com/amplify/latest/userguide/setting-up-GitHub-access.html)
3. An admin delegating the one-time app creation through an API client can use [05-amplify-bootstrap.json](../infrastructure/iam/05-amplify-bootstrap.json) and include `Project=WarmConnect` in the app creation request. For branch creation and ongoing access, open **App settings → General settings**, copy the **App ID**, substitute it in [06-amplify-app-operator.json](../infrastructure/iam/06-amplify-app-operator.json), and attach the resulting policy to the hosting operator. The static GitHub-connected build uses public Vite configuration values and requires no IAM runtime role.
4. After the backend stack is deployed, use its output values for the Amplify variables `VITE_WARMCONNECT_API_URL`, `VITE_COGNITO_DOMAIN`, and `VITE_COGNITO_CLIENT_ID`. Use the approved Amplify HTTPS origin as the stack's frontend origin so CORS and the Cognito callback align. Add the repository's SPA rewrite rule in Amplify and verify direct links after the build.

## Organisation demo access

After the P0 pool exists, register the designated demo user through the Cognito email flow and confirm their email. If delegating demo setup, replace `COGNITO_USER_POOL_ID` in [10-demo-organisation-admin.json](../infrastructure/iam/10-demo-organisation-admin.json) and attach it to the approved seed operator. It allows reading users from that pool and writing only organisation and membership records in the project table. Normal app users receive no AWS console or DynamoDB permissions.

## P1 and P2 permissions

P1's Open-Meteo calls, browser geolocation and Leaflet/OpenStreetMap rendering use HTTPS. Grouping, impact, and volunteer records use the existing core permissions. There are no additional AWS IAM policies for P1.

| When enabling this feature | JSON file | Attach to |
| --- | --- | --- |
| P2 private photos | [07-p2-core-media.json](../infrastructure/iam/07-p2-core-media.json) | Core Lambda role |
| P2 batch speech-to-text with a private S3 output | [08-p2-ai-transcribe.json](../infrastructure/iam/08-p2-ai-transcribe.json) | AI Lambda role |
| P2 named private media bucket | [09-p2-cloudformation-media-bucket.json](../infrastructure/iam/09-p2-cloudformation-media-bucket.json) | CloudFormation role |

The voice policy allows non-deferred Transcribe jobs named `warmconnect-dev-*`, with input under `audio/` and output under `transcripts/`. Enable these policies and set the CloudFormation parameter `EnableMedia=true` when approval covers S3 and Transcribe usage. The template expires recordings and transcripts after one day. Chat uses the HTTP API and DynamoDB. The browser generates certificates from confirmed delivery totals. [Transcribe IAM policy examples](https://docs.aws.amazon.com/transcribe/latest/dg/security_iam_id-based-policy-examples.html)

If first invocation of the chosen model fails with a Marketplace entitlement error, have an account administrator review the model in **Amazon Bedrock → Model catalog** in Mumbai. After approval for any applicable terms and charges, the administrator can enable the model or make the initial test invocation using an authorised identity. The AI runtime policy grants only inference on the configured model. [Bedrock model access](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html)
