# Backend Directory

This directory contains all server-side services, API handlers, business logic, and external integrations for the Lumaris platform. The backend is designed as a collection of modular services that handle specific domains of functionality.

## 📋 Table of Contents

- [Overview](#-overview)
- [Directory Structure](#-directory-structure)
- [Architecture](#-architecture)
- [Service Modules](#-service-modules)
- [API Endpoints](#-api-endpoints)
- [Database Integration](#-database-integration)
- [External Integrations](#-external-integrations)
- [Authentication & Authorization](#-authentication--authorization)
- [Error Handling](#-error-handling)
- [Development Guidelines](#-development-guidelines)
- [Testing](#-testing)

---

## 🎯 Overview

The backend is organized as a service-oriented architecture where each directory represents a specific domain or service. All services follow a consistent pattern of exporting a main function that handles API requests for that domain.

### Design Principles

- **Modular Architecture**: Each service is self-contained and independently testable
- **Consistent Interfaces**: Services export standardized function signatures
- **Error Resilience**: Comprehensive error handling and logging
- **Security First**: Input validation and secure data handling
- **Performance Optimized**: Efficient use of Cloudflare Workers resources

---

## 📁 Directory Structure

```
backend/
├── auth/                  # Authentication and authorization services
│   ├── index.js          # Main auth API handler
│   ├── jwt_jwt.js   # JWT JWT verification
│   ├── session.js        # Session token management
│   └── encoding.js       # Encoding utilities
├── ai/                    # AI-powered features
│   ├── index.js          # Main AI API handler
│   ├── basic.js          # Basic AI chat functionality
│   ├── pictures.js       # Image generation and analysis
│   ├── reasonning.js     # Advanced reasoning models
│   ├── search_web.js     # Web search integration
│   ├── notes_remarks.js  # Note and remark analysis
│   ├── core.js           # Core AI utilities
│   ├── gateway_logs.js   # Conversation logging
│   ├── gateway_metadata.js # Gateway metadata management
│   └── limits.js         # AI usage limits and tracking
├── cache/                 # Caching layer
│   ├── index.js          # Main cache API handler
│   ├── get.js            # Cache retrieval
│   ├── set.js            # Cache storage
│   ├── delete.js         # Cache invalidation
│   └── calcul_history.js # Calculation history caching
├── database/              # Database operations
│   ├── pomodoro.js       # Pomodoro timer data
│   ├── websites.js       # Website blocking rules
│   ├── mega_client.js    # mega-client-worker service-binding client
│   ├── storage_stats.js  # Storage statistics
│   └── notes.js          # General note operations
├── notifications/         # Notification services
│   ├── index.js          # Main notifications API handler
│   ├── mail.js           # Email notifications
│   └── notifier.js       # Notification delivery system
├── settings/              # Settings management
│   ├── stats.js          # Usage statistics
│   └── customization.js # User customization settings
└── tools/                 # Utility tools
    ├── index.js          # Main tools API handler
    ├── converter.js      # Data conversion utilities
    └── calcul_history.js # Calculation history management
```

---

## 🏗️ Architecture

### Service Pattern

Each backend service follows a consistent pattern:

```javascript
// Service structure
export async function ServiceName(env, subpath, method, headers, body, request) {
  // Route handling based on subpath and method
  // Business logic
  // External API calls
  // Database operations
  // Response formatting
  return response;
}
```

### Request Flow

```
1. Client Request → Main index.js
2. Route Matching → Service Handler
3. Authentication → JWT Validation
4. Authorization → Permission Check
5. Business Logic → Service Processing
6. Data Access → Database/External API
7. Response → JSON Response
```

### Error Handling Strategy

All services implement consistent error handling:

```javascript
try {
  // Business logic
  return result;
} catch (error) {
  console.error("Service error:", error);
  return { error: error.message, status: 500 };
}
```

---

## 🔧 Service Modules

### Authentication Service (`auth/`)

**Purpose**: Handle user authentication and authorization

**Key Functions**:
- `Auth(env, path, method, body, request)`: Main auth handler
- `verifyJWTToken(token, jwtUrl)`: Verify JWT JWT
- `issueSessionToken(env, payload)`: Generate session token
- `verifySessionToken(env, token)`: Validate session token

**API Endpoints**:
- `POST /api/auth/session`: Exchange JWT token for session token
- `POST /api/auth/check`: Validate session token

**Dependencies**: JWT

### AI Service (`ai/`)

**Purpose**: Provide AI-powered features using Cloudflare Workers AI

**Key Functions**:
- `AIfunction(env, subpath, method, headers, body, request)`: Main AI handler
- `basic(env, model, params)`: Basic AI chat
- `pictures(env, model, params)`: Image generation/analysis
- `reasonning(env, model, params)`: Advanced reasoning
- `search_web(env, model, params)`: Web search integration
- `notes_remarks(env, model, params)`: Note analysis

**API Endpoints**:
- `GET /api/ai/categories`: Get available AI models and categories
- `POST /api/ai/chat`: Unified AI chat interface
- `GET /api/ai/conversations`: List conversations
- `GET /api/ai/conversations/:id`: Get specific conversation
- `DELETE /api/ai/conversations/:id`: Delete conversation
- `GET /api/ai/limits`: Get AI usage limits

**Dependencies**: Cloudflare Workers AI, KV storage

**Model Categories**:
- `basic`: General purpose AI models
- `pictures`: Image generation and analysis
- `reasonning`: Advanced reasoning models
- `search_web`: Web search enabled models
- `notes_remarks`: Note and remark analysis

### Cache Service (`cache/`)

**Purpose**: Provide caching layer for performance optimization

**Key Functions**:
- `Cache(env, subpath, method, body)`: Main cache handler
- Cache operations using KV storage
- Calculation history caching

**API Endpoints**:
- `GET /api/cache/:key`: Retrieve cached value
- `POST /api/cache/:key`: Store value in cache
- `DELETE /api/cache/:key`: Remove from cache

**Dependencies**: Cloudflare KV

### Database Service (`database/`)

**Purpose**: Handle all database operations for persistent data storage

**Key Functions**:
- `Pomodoro(env, subpath, method, body)`: Pomodoro timer operations
- `WebsitesFunction(env, subpath, method, body)`: Website blocking rules
- `megaFilesProxy(env, sub, method, body, headers)`: `/api/files/*` proxy to mega-client-worker

**API Endpoints**:
- `GET/POST /api/pomodoro/*`: Pomodoro timer management
- `GET/POST/DELETE /api/websites/*`: Website blocking rules
- `GET/POST /api/files/*`: File management operations

**Dependencies**: D1 database, MEGA API

### ÉcoleDirecte Service (via `ed-client-worker`)

**Purpose**: provide sanitized account mirrors for feeds fetched directly
from ÉcoleDirecte on the user's device.

**Key Functions**:
- `/api/ed/*` requests are forwarded to `env.ED_CLIENT.fetch(...)` — a service
  binding declared in `wrangler.jsonc` (`services: [{ binding: "ED_CLIENT",
  service: "ed-client-worker" }]`)
- The `check_grades` workflow reads imported `new-grades` through the service binding

See the `ed-client-worker` repository for the ED API surface and docs.

### Notifications Service (`notifications/`)

**Purpose**: Handle user notifications and alerts

**Key Functions**:
- `sendMail(env, mailOptions)`: Send email notifications
- Notification delivery system

**API Endpoints**: Integrated into other services

**Dependencies**: Nodemailer, SMTP service

### Settings Service (`settings/`)

**Purpose**: Manage user settings and application statistics

**Key Functions**:
- `StatsFunction(env)`: Get usage statistics
- `CustomizationFunction(env, subpath, method, body, session)`: User customization

**API Endpoints**:
- `GET /api/settings/stats`: Get usage statistics
- `GET/PUT /api/settings/customization`: User customization settings

**Dependencies**: D1 database

### Tools Service (`tools/`)

**Purpose**: Provide utility tools and converters

**Key Functions**:
- `ToolsFunction(env, subpath, method, body)`: Main tools handler
- Data conversion utilities
- Calculation history management

**API Endpoints**:
- `POST /api/tools/*`: Various tool operations

**Dependencies**: None (internal utilities)

---

## 🔌 API Endpoints

### Authentication Endpoints

#### POST `/api/auth/session`
Exchange JWT token for session token

**Request Body**:
```json
{
  "access_token": "jwt_access_token"
}
```

**Response**:
```json
{
  "valid": true,
  "token": "session_token",
  "exp": 1234567890,
  "expiresIn": 3600
}
```

### AI Endpoints

#### GET `/api/ai/categories`
Get available AI models and categories

**Response**:
```json
{
  "categories": ["basic", "pictures", "reasonning", "search_web"],
  "availableModels": [
    {
      "model": "@cf/meta/llama-2-7b-chat-int8",
      "name": "Llama 2 7B Chat",
      "description": "General purpose chat model",
      "type": "text-generation",
      "consumption": 5,
      "categories": ["basic", "search_web"]
    }
  ],
  "categorizedModels": {
    "basic": [...],
    "pictures": [...],
    "reasonning": [...],
    "search_web": [...]
  }
}
```

#### POST `/api/ai/chat`
Unified AI chat interface

**Request Body**:
```json
{
  "category": "basic",
  "model": "@cf/meta/llama-2-7b-chat-int8",
  "prompt": "Explain quantum computing",
  "conversationId": "optional_conversation_id",
  "conversationName": "Optional conversation name"
}
```

**Response**:
```json
{
  "response": "AI response text",
  "conversationId": "conversation_id",
  "conversationName": "conversation_name",
  "usage": {
    "tokens": 150,
    "model": "model_name"
  }
}
```

### ÉcoleDirecte endpoints

The device connects directly to ÉcoleDirecte. Lumaris stores sanitized
grades, homework and timetable feeds in per-account D1 mirrors.

- POST /api/ed/import accepts filtered feeds from the signed-in student.
- GET /api/ed/grades, /averages, /new-grades, /homeworks, /timetable and
  /subjects reads the account mirrors.
- POST /api/ed/homeworks/done acknowledges a device write to ÉcoleDirecte.
- POST /api/ed/homeworks/queue-done stores a desired state when the current
  device has no direct ED session; the iPhone applies it at its next ED sync.
- GET /api/ed/homeworks/pending reads those queued writes for that sync.
- GET /api/ed/marks and its write methods manage Lumaris-only manual marks.
- /api/ed/files/* is retired; file contents and operations run on the device.

The account setting `ed.requests.policy` pauses device-to-ÉcoleDirecte requests
for a selected time or until manual reactivation. It is stored in
`settings.workspace_prefs`; the worker does not make live ÉcoleDirecte calls.
Task setting `ed.breaks.recurrence` selects recurring tasks and folders to skip
on dated school breaks extracted from the sanitized `school_data.ed_timetable`
mirror. Per-task exclusions override folder selections. Projected break dates
are returned to clients but are stripped before task writes, so this behavior
does not alter the task recurrence stored in D1. These features reuse existing
tables and bindings and need no schema migration.

### Database Endpoints

#### GET `/api/pomodoro/sessions`
Get Pomodoro sessions

**Response**:
```json
{
  "sessions": [
    {
      "id": 1,
      "duration": 25,
      "subject": "Mathematics",
      "completed": true,
      "timestamp": "2024-01-15T10:00:00Z"
    }
  ]
}
```

#### POST `/api/files/upload`
Legacy multipart upload or JSON URL import. For a remote source, send `{ "relativePath": "docs/file.pdf", "url": "https://…", "size": 12345 }`; `size` is optional when the source provides a valid `Content-Length`. The MEGA worker fetches and streams the source directly. Remote files without an exact size cannot be imported because MEGA requires the size before opening an upload.

#### POST `/api/files/upload-stream?path=<relative-path>`
Upload a file as an `application/octet-stream` body with `X-File-Size` set to the exact byte count. The authenticated main client relays the request body stream to `mega-client-worker`; the 64 MiB limit is checked against the actual bytes there. This keeps multipart parsing and full-file buffer copies out of both Workers.

**Request**: Multipart form data with file

**Response**:
```json
{
  "success": true,
  "file_id": "file_id",
  "url": "https://storage.url/file"
}
```

---

## 💾 Database Integration

### D1 Database Usage

The backend uses Cloudflare D1 for persistent storage:

**Database Schema**:
- Users table: User account information
- Settings table: User customization settings
- Pomodoro table: Pomodoro timer sessions
- Websites table: Website blocking rules
- Study notes table: Study notes and content
- Files table: File metadata and organization

**Connection**:
```javascript
// Database access through env binding
const result = await env.settings.prepare("SELECT * FROM users WHERE id = ?").bind(userId).all();
```

### KV Storage Usage

Cloudflare KV is used for caching and session management:

**Use Cases**:
- Deleted conversation tracking
- Cache for frequently accessed data
- Session token validation
- Calculation history

**Operations**:
```javascript
// Get value
const value = await env.deleted_chats.get(key);

// Set value
await env.deleted_chats.put(key, value, { expirationTtl: 3600 });

// Delete value
await env.deleted_chats.delete(key);
```

---

## 🔗 External Integrations

### JWT Integration

**Purpose**: Authentication and user management

**Usage**:
- JWT token verification
- User authentication
- Session management

**Configuration**:
```toml
[vars]
JWT_URL = "https://xyz.jwt.co"
JWT_ANON_KEY = "your_anon_key"
```

### Cloudflare Workers AI

**Purpose**: AI model inference

**Usage**:
- Text generation
- Image generation
- Web search
- Advanced reasoning

**Configuration**:
```toml
[ai]
name = "AI"
binding = "AI"

[vars]
CLOUDFLARE_ACCOUNT_ID = "your_account_id"
```

### ÉcoleDirecte API

**Purpose**: French school system integration

**Usage**:
- Grade retrieval
- Homework management
- Timetable access
- Student information

**Authentication**: Token-based authentication with ÉcoleDirecte

### MEGA.nz API (`mega-client-worker`)

**Purpose**: Cloud storage integration — owned by the dedicated
`mega-client-worker`, reached via the `MEGA_CLIENT` service binding.

**Usage**:
- `/api/files/*` proxied to the MEGA worker (`mega_client.js`)
- Small state files (pomodoro, websites) via `megaStateGet`/`megaStatePut`
- Storage stats via `megaStats`
- User file downloads return public MEGA URLs (no content loaded in Workers)

**Dependencies**: `MEGA_CLIENT` service binding; credentials live on
`mega-client-worker`

### Email Service

**Purpose**: Notification delivery

**Usage**:
- Error notifications
- User alerts
- System notifications

**Dependencies**: Nodemailer, SMTP service

---

## 🔐 Authentication & Authorization

### JWT Token Management

**Session Token Flow**:
1. User authenticates with JWT
2. Frontend receives JWT access token
3. Frontend exchanges for server session token
4. Session token used for API requests
5. Session token validated on each request

**Token Structure**:
```javascript
{
  user_id: "user_id",
  exp: expiration_timestamp,
  iat: issued_at_timestamp
}
```

### Authorization Middleware

All protected routes require valid JWT:

```javascript
const authHeader = headers.get("Authorization") || "";
const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
const session = await verifySessionToken(env, bearer);
if (!session.valid) {
  return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
}
```

### Turnstile Integration

Bot protection using Cloudflare Turnstile:

```javascript
const result = await verifyTurnstileToken(env, token, remoteip);
if (!result.success) {
  return { error: "invalid_captcha" };
}
```

---

## ⚠️ Error Handling

### Standard Error Response

All services return consistent error responses:

```json
{
  "error": "error_message",
  "status": 500,
  "details": "additional_error_details"
}
```

### Error Categories

- **Authentication Errors**: Invalid tokens, expired sessions
- **Authorization Errors**: Insufficient permissions
- **Validation Errors**: Invalid input data
- **External API Errors**: Third-party service failures
- **Database Errors**: Query failures, connection issues

### Logging Strategy

Comprehensive logging for debugging and monitoring:

```javascript
console.error("Service error:", error);
console.log("Request info:", { method, path, body });
```

---

## 🛠️ Development Guidelines

### Service Creation Pattern

When creating a new service:

1. **Create directory**: `backend/new_service/`
2. **Implement handler**: `index.js` with main function
3. **Add routing**: Update main `index.js` to include new service
4. **Add documentation**: Document API endpoints
5. **Add tests**: Create test cases
6. **Update main README**: Document the new service

### Code Standards

- **Function Naming**: Use descriptive names (e.g., `getUserData`)
- **Error Handling**: Always include try-catch blocks
- **Input Validation**: Validate all input parameters
- **Response Format**: Consistent JSON responses
- **Logging**: Include context in log messages

### Security Best Practices

- **Input Validation**: Validate and sanitize all inputs
- **SQL Injection**: Use parameterized queries
- **Secrets Management**: Never hardcode secrets
- **Rate Limiting**: Implement rate limiting for API endpoints
- **CORS**: Configure CORS properly

---

## 🧪 Testing

### Unit Testing

Test individual service functions:

```javascript
// Test authentication
test("verifySessionToken validates valid token", async () => {
  const result = await verifySessionToken(env, validToken);
  expect(result.valid).toBe(true);
});
```

### Integration Testing

Test service interactions:

```javascript
// Test AI service with database
test("AI chat stores conversation in database", async () => {
  const response = await AIfunction(env, "chat", "POST", headers, body);
  expect(response.conversationId).toBeDefined();
});
```

### API Testing

Test complete API flows:

```bash
# Test authentication
curl -X POST https://api.example.com/api/auth/session \
  -H "Content-Type: application/json" \
  -d '{"access_token": "token"}'

# Test AI chat
curl -X POST https://api.example.com/api/ai/chat \
  -H "Authorization: Bearer session_token" \
  -H "Content-Type: application/json" \
  -d '{"category": "basic", "prompt": "Hello"}'
```

---

## 📚 Additional Documentation

For detailed information about specific services, see:

- <ref_file file="/Users/danielersen/Projets/Lumaris/client-worker/src/backend/auth/README.md" /> - Authentication service
- <ref_file file="/Users/danielersen/Projets/Lumaris/client-worker/src/backend/ai/README.md" /> - AI service
- <ref_file file="/Users/danielersen/Projets/Lumaris/ed_client_worker/src/backend/ecole_directe/README.md" /> - ÉcoleDirecte integration
- <ref_file file="/Users/danielersen/Projets/Lumaris/client-worker/src/backend/database/README.md" /> - Database operations

---

## 🚀 Deployment

Backend services are deployed as part of the Cloudflare Worker:

```bash
# Deploy to development
wrangler dev

# Deploy to production
wrangler deploy --env production
```

All backend code is bundled and optimized automatically during deployment.

---

## 📝 Notes

- All services are designed for edge deployment
- Database connections use Cloudflare D1 binding
- External API calls should include proper error handling
- Rate limiting should be implemented for external APIs
- Cache frequently accessed data using KV storage

---

<p align="center">
  <strong>Last Updated: 2024-08-15</strong>
</p>
