# WarmConnect AI assistant

The assistant uses retrieval-augmented generation (RAG) with the existing model API. Its knowledge corpus is a versioned, searchable application guide in `backend/assistant_knowledge.py`. The retrieval layer in `backend/assistant_context.py` searches the guide using English, Hindi and Hinglish keywords and retrieves current structured records using existing application services. A vector database or an Amazon Bedrock Knowledge Base is unnecessary for this small, application-specific corpus.

For every question, the backend:

1. Takes the account identity from the verified Cognito access token (or the loopback development fixture).
2. Resolves the account's organisation membership from DynamoDB.
3. Selects relevant application guide entries and live data using the question, recent conversation and current page context.
4. Uses server-side authorization to retrieve personal requests, donations, commitments, volunteering interests, conversations and other accessible records. NGO members can additionally retrieve their organisation's stock, collections, assigned requests, published activities and grouped demand.
5. Supplies bounded retrieved context to the configured language model. The assistant returns an answer, source links and any reviewable workflow draft.

Conversation history stays in the active assistant page and is sent with the next question. Live data is refreshed on each request. The assistant's data access is read-only, and sensitive contact details and exact addresses are omitted from model context. Existing application pages handle authorized actions and review.

## Local development

Use the existing local DynamoDB instance and React setup in the README. The AI server supports a loopback Ollama model for local generation. For example, once Ollama is running and `ollama list` shows `qwen2.5:3b`, restart the local Python API:

```powershell
$env:WARMCONNECT_TABLE = 'warmconnect-local'
.\.venv\Scripts\python.exe -m backend.local --database http://127.0.0.1:8091 --fixtures --ollama-model qwen2.5:3b
```

In the frontend terminal:

```powershell
$env:VITE_WARMCONNECT_LOCAL_AUTH = 'true'
npm.cmd run dev
```

Use one of the fixture accounts on the local sign-in page. A real local model must be available at `http://127.0.0.1:11434`. The local model name may be changed to another compatible installed Ollama chat model. The AWS model remains Qwen3-32B through Bedrock.

Example questions for local verification:

- What are my active requests?
- How many blankets have I donated this month?
- What volunteering activities have I expressed interest in?
- Which deliveries are waiting for my confirmation?
- मेरे पास कौन-से अनुरोध बाकी हैं?
- As the NGO fixture, what items are available in our stock?
- As the NGO fixture, which of our requests are unfulfilled?
- Open a request or pickup page, select AI assistant, and ask what the current record shows.
- Switch from the NGO to an unrelated account and ask to view private stock or another user's conversation. The assistant must retrieve only the records authorized for the current identity.

## Changes required on AWS for deployment

The deployment uses the existing Mumbai stack, Cognito authorizer, API Gateway routes, Lambda functions, DynamoDB table, and Bedrock model. The only new AWS runtime permission is read access to the WarmConnect table for the AI Lambda.

### Account administrator

In the AWS console, open **IAM → Policies → WarmConnectDevAI** and update its policy document using [04-ai-lambda-role.json](../infrastructure/iam/04-ai-lambda-role.json).

- Substitute the actual 12-digit account ID wherever `ACCOUNT_ID` appears.
- Substitute `qwen.qwen3-32b-v1:0` for `BEDROCK_MODEL_ID` if the deployed model is still the configured Qwen model.
- Keep the existing Bedrock invocation and CloudWatch logging permissions.
- The added statement grants `dynamodb:GetItem` and `dynamodb:Scan` on exactly `arn:aws:dynamodb:ap-south-1:ACCOUNT_ID:table/warmconnect-dev`.
- Verify that the policy is attached to the existing `warmconnect-dev-ai` Lambda execution role.

No additional AWS vector storage, embedding model, S3 knowledge bucket or Bedrock Knowledge Base provisioning is required by this implementation.

### Developer deployment

An account administrator can grant a dedicated developer identity the existing `WarmConnectDevDeploy` policy, following [the AWS access guide](aws-iam-console.md), or the existing deployment operator can deploy the branch.

The stack template now supplies `WARMCONNECT_TABLE` to the AI Lambda. Build and deploy the updated backend using the existing SAM instructions in the README, keeping the deployed region, model, Cognito domain, media and voice parameter values. Deploy the updated React frontend through the existing Amplify workflow. If the developer will operate Amplify directly, grant the existing app-scoped hosting operator policy in `infrastructure/iam/06-amplify-app-operator.json`.

After deployment, verify the assistant with separate signed-in individual and NGO accounts and check that sources and access boundaries are correct. Bedrock inference charges continue to apply for AI requests. DynamoDB reads increase according to the relevant records retrieved.
