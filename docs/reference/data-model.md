# Data Model

Cognitive Chat uses PostgreSQL for structured data and pgvector for vector
storage.

## Core Entities

### User

Stores user profile and authentication details.

- `id`: UUID (Primary Key)
- `email`: String (Unique)
- `name`: String
- `avatar_url`: String
- `created_at`: Timestamp

### Thread

Represents an individual chat session.

- `id`: UUID (Primary Key)
- `user_id`: UUID (Foreign Key -> User)
- `title`: String
- `last_message_at`: Timestamp

### Message

Stores individual user and agent messages.

- `id`: UUID (Primary Key)
- `thread_id`: UUID (Foreign Key -> Thread)
- `role`: Enum (user, assistant, system)
- `content`: Text
- `metadata`: JSONB
- `created_at`: Timestamp

### Knowledge Item (Vector)

Used for RAG and long-term memory.

- `id`: UUID (Primary Key)
- `content`: Text
- `embedding`: Vector(1536)
- `metadata`: JSONB
- `source`: String

## Relationships

- A **User** has many **Threads**.
- A **Thread** has many **Messages**.
- **Knowledge Items** are globally accessible but can be filtered via metadata
  by `user_id` or `workspace`.
