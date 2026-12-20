# WarmConnect

**Share warmth. Spread kindness.**

WarmConnect is an AI-powered community platform for coordinating winter relief for people and animals. It connects individuals who need help, donors who can provide winter essentials, volunteers who can assist in person, and NGOs that can coordinate collection and distribution.

[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![AWS](https://img.shields.io/badge/AWS-Serverless-FF9900)](https://aws.amazon.com/)
[![Amazon Bedrock](https://img.shields.io/badge/AI-Amazon%20Bedrock-8C4FFF)](https://aws.amazon.com/bedrock/)

**[Launch WarmConnect — Live Demo](https://main.d3dwk37an9kyvy.amplifyapp.com/)** · [How it works](#how-it-works) · [Features](#key-features) · [AWS usage](#how-we-use-aws) · [Screenshots](#application-screenshots)

![WarmConnect homepage with the community winter relief illustration, nearby requests and ways to help](docs/screenshots/home.jpg)

## The problem

During winter, people without adequate shelter, warm clothing or food, and animals exposed to cold weather, can struggle to access essential resources. At the same time, neighbours and local organisations often have supplies or time to contribute. Relief efforts can become fragmented when reports, donations, pickup arrangements and delivery confirmations are scattered across different channels.

NGOs also need to know which requests are urgent, what inventory is available, and which donations best meet a specific need.

## Our solution

WarmConnect helps communities respond to winter needs for people and street animals. A passerby can report a need by voice or text, a neighbour can find a nearby request and pledge supplies, and an NGO can combine offers from multiple donors when one donation cannot cover the full request.

The app tracks assistance from the first report through pickup, handover and delivery confirmation. Location and weather information help identify local and urgent needs, while AI simplifies reporting, recommends suitable resources and helps users navigate their contributions. The demo includes sample data from Jaipur, India.

## Try WarmConnect

Visit the [live application](https://main.d3dwk37an9kyvy.amplifyapp.com/) and choose one of the guest options on the Welcome screen. No registration is required for the demo.

| Demo role | What you can explore |
| --- | --- |
| **Guest User** | Find nearby requests, report a need, offer winter essentials, explore volunteering, and ask the AI assistant. |
| **Guest NGO** | Browse requests, compare and reserve donations, manage pickups and collected inventory, and coordinate distribution. |

Each guest session has its own sample data and expires after two hours. Use **Exit demo** to return to the Welcome screen. For a persistent account, register with an email address and complete your profile.

## Key features

| Feature | How it helps |
| --- | --- |
| **Request and report a need** | Request essentials for yourself, report a need for someone else or an animal, and track outstanding and delivered quantities. |
| **Donations and fulfilment** | Donate directly to a request or list available items for collection. Multiple contributions can satisfy a request, with quantities tracked through reservation and delivery confirmation. |
| **AI-powered smart matching** | NGOs receive suitable donation recommendations based on item compatibility, category, distance, quantity and pickup readiness. They can compare alternatives and adjust reservations. |
| **Location-based discovery** | Search Indian addresses and landmarks, browse neighbourhood requests, filter by distance and explore interactive maps. |
| **Weather-aware prioritisation** | Forecast information and reported urgency help surface winter assistance needs. |
| **Multilingual AI assistant** | Ask questions in English, Hindi or Hinglish about accessible requests, contributions, activities and organisation data, and follow links to relevant records. |
| **Voice-enabled reporting** | Dictate a report or donation using the microphone, then review the transcribed text before submitting. AI can extract structured details from natural-language descriptions. |
| **NGO coordination** | Manage donation pickups, collected inventory, adopted requests, reservation plans and distribution. |
| **Volunteering and communication** | Explore local volunteering opportunities, express interest, create organisation activities and coordinate through in-app messages. |
| **Community impact and recognition** | View confirmed contribution summaries, earn rewards and download contribution certificates. |
| **Responsive experience** | Access the same workflows from desktop and mobile browsers. |

## How it works

```mermaid
flowchart LR
    A[Report a winter need] --> B[Publish request]
    B --> C[Discover nearby needs]
    D[Donor lists available supplies] --> E[Match and reserve resources]
    C --> E
    E --> F[Coordinate pickup or direct delivery]
    F --> G[Confirm delivered quantities]
    G --> H[Update request and community impact]
```

1. **Report** a need with the location, required items, quantity and relevant details.
2. **Discover** open requests or available donations by location and category.
3. **Match** donations to needs through individual pledges or NGO-assisted matching.
4. **Reserve and coordinate** the required quantities, arranging pickup or direct delivery with the relevant participants.
5. **Confirm** the delivery and update remaining quantities and contribution records. Partial deliveries keep remaining needs visible.

## AI-powered assistance

WarmConnect integrates Amazon Bedrock with the Qwen3-32B model at several points in the relief workflow.

- **Smart matching** uses AI to assess the suitability of a donation against the requested item, specifications and beneficiary. The backend combines semantic suitability with availability, distance, quantity and readiness, and provides a manual matching option if AI recommendations are unavailable.
- **Structured extraction** turns English, Hindi and Hinglish descriptions into reviewable resource requests or donation details.
- **Retrieval-augmented generation (RAG)** retrieves relevant application guidance and current records the signed-in account is authorised to access. The assistant answers using this context and links to relevant pages.
- **Voice input** streams microphone audio to Amazon Transcribe and provides editable text for the existing reporting, donation and assistant workflows.

The assistant has read-only access to authorised application data. Users review drafts and complete actions through the application. See the [AI assistant implementation guide](docs/assistant-rag.md) for the retrieval architecture and AWS configuration.

## Application screenshots

The following screenshots were captured using the live guest demo and its sample data.

| NGO dashboard | Smart matching and reservation |
| --- | --- |
| ![NGO dashboard showing available donations and collected inventory](docs/screenshots/ngo.jpg) | ![Matching view showing a selected donation for an urgent blanket request](docs/screenshots/smart-matching.jpg) |

| Mobile experience | AI assistant |
| --- | --- |
| ![WarmConnect mobile homepage showing nearby requests and bottom navigation](docs/screenshots/mobile.jpg) | ![Assistant responding to a nearby donation question with relevant request links](docs/screenshots/assistant.jpg) |

## Technology stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, React Router, Lucide |
| Maps | Leaflet, MapLibre GL, OpenFreeMap |
| Backend | Python 3.13, AWS Lambda, Amazon API Gateway HTTP API |
| Database | Amazon DynamoDB |
| Authentication | Amazon Cognito |
| AI and retrieval | Amazon Bedrock, Qwen3-32B, application-specific RAG |
| Voice | Amazon Transcribe Streaming |
| Address search | Amazon Location Service Places |
| Weather | Open-Meteo |
| Private media | Amazon S3 |
| Hosting and infrastructure | AWS Amplify Hosting, AWS SAM, AWS CloudFormation, Amazon CloudWatch |

## System architecture

WarmConnect uses a serverless AWS backend deployed in the Mumbai region (`ap-south-1`). The React application communicates with the Python APIs over HTTPS, while DynamoDB stores application records and guest sessions.

```mermaid
flowchart TD
    U[Individual or NGO] --> F[React and TypeScript frontend on AWS Amplify]
    F <-->|Sign-in and tokens| C[Amazon Cognito]
    F -->|HTTPS API requests| G[Amazon API Gateway]
    C -.->|JWT authorisation| G
    G --> P[Core Python Lambda]
    G --> A[AI Python Lambda]
    P <--> D[(Amazon DynamoDB)]
    A --> D
    P --> B[Amazon Bedrock: Qwen3-32B]
    A --> B
    P --> L[Amazon Location Places]
    P --> W[Open-Meteo]
    P --> S[(Private Amazon S3 media bucket)]
    F <-->|Signed media URLs| S
    P -->|Short-lived streaming authorisation| F
    F <-->|Live audio and transcription| T[Amazon Transcribe Streaming]
```

## How we use AWS

### AWS open-source tools

- **AWS Serverless Application Model (AWS SAM) and SAM CLI.** We defined our backend infrastructure in a SAM template and used the SAM CLI to validate, package and deploy it through AWS CloudFormation.
- **Boto3 (AWS SDK for Python).** Our Python Lambda functions use Boto3 to read and write DynamoDB records, invoke Amazon Bedrock and generate short-lived signed URLs for private S3 photos.
- **Smithy EventStream Codec (`@smithy/eventstream-codec`).** We use this TypeScript package in the browser to encode microphone audio chunks for Amazon Transcribe Streaming and decode the transcription events it returns.

### AWS services

| AWS service | How WarmConnect uses it |
| --- | --- |
| **AWS Amplify Hosting** | Hosts the responsive React application and serves its routes and static assets. |
| **Amazon Cognito** | Handles email registration, verification and sign-in. Protected requests carry Cognito access tokens, and the backend checks organisation membership before permitting NGO actions. Guest access uses temporary, isolated demo sessions. |
| **Amazon API Gateway and AWS Lambda** | API Gateway routes HTTPS requests and validates Cognito tokens on protected routes. Python Lambda functions run the workflows for reporting needs, posting offers, pledging items, reserving donations and confirming delivery. A dedicated AI Lambda supports extraction and the conversational assistant. |
| **Amazon DynamoDB** | Stores requests, offers, quantities, reservations and delivery status. When an NGO reserves supplies from multiple donors, Lambda checks available stock and outstanding need. DynamoDB updates the donations and request quantities in a single transaction. If an offer changes, the full reservation fails atomically, preventing a partially reserved plan. |
| **Amazon Transcribe Streaming** | Allows a passerby to report a need using the microphone in English, Hindi or mixed Hindi and English. The browser streams audio directly to Transcribe and displays editable text for review. WarmConnect retains no original audio recordings. |
| **Amazon Bedrock** | The Qwen3-32B model turns natural-language descriptions into reviewable request or donation drafts, assesses whether available offers suit a request and powers the conversational assistant using relevant records the account is authorised to access. |
| **Amazon Location Service** | Provides place search and reverse geocoding, allowing users to select a location for a request or pickup without typing a full address. Location coordinates support nearby discovery and matching. |
| **Amazon S3** | Stores uploaded photos in a private bucket. The backend issues short-lived signed URLs for authorised uploads and retrieval. Public discovery uses approximate locations. Exact addresses, contact details and photos are restricted by participant access rules. |
| **Amazon CloudWatch** | Captures Lambda logs used to investigate API errors, AI failures and other issues in the deployed application. |

### AWS deployment

WarmConnect is deployed in the AWS Mumbai region (`ap-south-1`). The application is available at the [live Amplify website](https://main.d3dwk37an9kyvy.amplifyapp.com/).

- [AWS SAM infrastructure template](infrastructure/template.yaml)
- [AWS IAM and deployment guide](docs/aws-iam-console.md)

## Repository structure

```text
WarmConnect/
├── src/                  React pages, components, API client and styling
├── public/               Static assets, illustrations and voice worklet
├── backend/              Python API, AI, matching, storage and domain logic
├── infrastructure/       AWS SAM template, IAM policies and build tooling
├── tests/                Backend workflow and regression tests
├── docs/                 AI, AWS deployment, screenshots and project status
├── design/               Illustration concepts
├── check_ui.py            Browser workflow verification
├── .env.example          Public frontend configuration template
├── amplify.yml           Amplify build configuration
└── README.md
```

## Testing and verification

The backend test suite covers request creation, concurrent reservations, retries, authorisation and partial fulfilment. Browser verification covers the reporter-to-donor delivery workflow and responsive desktop and mobile interfaces. See the [implementation status and verification checklist](docs/progress.md) for details.

## Social impact

WarmConnect is designed to make winter assistance easier to coordinate at a neighbourhood level. By keeping resource needs, available donations and volunteer participation visible, the platform helps communities work together to deliver support where it is needed.

The project aims to improve access to warmth and essential resources, reduce gaps in allocation, support NGO coordination and encourage participation through transparent contribution tracking. Impact summaries are based on confirmed contributions. The guest demo showcases the workflow through illustrative data.

## Project documentation

- [Frontend guide](FRONTEND.md)
- [AI assistant and RAG guide](docs/assistant-rag.md)
- [AWS IAM and deployment guide](docs/aws-iam-console.md)
- [Implementation status and verification checklist](docs/progress.md)

The core platform is deployed on AWS Amplify. The [status checklist](docs/progress.md) records workflow verification and ongoing multilingual quality validation.

## Team and contributors

Built by the WarmConnect team, Anushka Jain, Saniya and Tanishka.

View the [GitHub contributors](https://github.com/Tanishka290305/WarmConnect/graphs/contributors).
