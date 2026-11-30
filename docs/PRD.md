# Product Requirements Document (v1)

## Core Features
1. **Authentication:** Sign up, log in, and log out with email and password (hashed passwords, HTTP-only session cookies).
2. **Posts:** Authenticated users can create text posts (max 280 characters) and delete only their own posts.
3. **Feed:** A chronological feed showing posts with author username, timestamp, and like count.

## Non-Goals (Out of Scope for v1)
- Image/video uploads
- Direct messaging
- Follow/unfollow graph or algorithmic ranking
- Real-time WebSockets
