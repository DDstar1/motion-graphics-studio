# MotionWeave VPS Deployment Guide

## Deployment Architecture

```
GitHub Actions
  ↓
  Build Docker image (frontend/)
  ↓
  SSH deploy to VPS (216.158.233.6)
  ↓
  /usr/local/sbin/motionweave-deploy-web
  ↓
  Docker run on VPS → Port 3003
  ↓
  nginx upstream to weavemotion.xyz
```

## GitHub Actions Setup

### Secrets Required
- `MOTIONWEAVE_WEB_DEPLOY_KEY` - SSH private key for deployment user
- `VIDEO_PROCESSOR_HOST_KEY` - VPS host key (format: `216.158.233.6 ssh-ed25519 AAAAC3Nza...`)
- `NEXT_PUBLIC_SUPABASE_URL` - Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` - Supabase anon key

### Workflows
- **publish-packages.yml** - Builds Docker images → GHCR
- **website-vps-deploy.yml** - Deploys to VPS (triggered on `frontend/` changes)

## VPS Setup (216.158.233.6)

### Deployment User
- Username: `motionweave-web-deploy`
- Home: `/opt/motionweave-web/`
- SSH key in: `/opt/motionweave-web/.ssh/authorized_keys`
- Deployment script: `/usr/local/sbin/motionweave-deploy-web`

### Key Files
- **Docker container**: `motionweave-web:latest` (Blue/Green slots)
- **Port mapping**: `127.0.0.1:3002` (blue) or `127.0.0.1:3003` (green)
- **nginx config**: `/etc/nginx/conf.d/motionweave-web-upstream.conf`
- **Deployment lock**: `/opt/motionweave-web/deploy.lock`

## Current Issue: Docker Build Missing Deployment Files

### Error
```
docker cp: /app/deployment/env-control.py not found
docker cp: /app/deployment/deploy-vps.sh not found
```

### Root Cause
The deployment helper scripts (`deploy-vps.sh`, `env-control.py`, etc.) are in the `frontend/` directory on disk but are not being copied into the Docker image.

### Files That Need to Be in Docker Image
Located in `frontend/` directory:
- `deploy-vps.sh` - Main deployment script
- `retire-vps.sh` - Cleanup script
- `env-control.py` - Environment controller
- `monitor-vps.py` - Monitoring helper
- `retain-vps.py` - Retention/cleanup helper
- `install-env-control.sh` - Installation script

Expected path in Docker: `/app/deployment/`

### Dockerfile Solution

The `frontend/Dockerfile` includes this line:
```dockerfile
COPY --chown=10001:10001 deploy-vps.sh retire-vps.sh monitor-vps.py retain-vps.py env-control.py install-env-control.sh ./deployment/
```

This should work because:
1. Build context is set to `frontend/` in GitHub Actions
2. Files exist in `frontend/` directory
3. COPY copies them to `/app/deployment/` in the container

**To debug:**
```bash
# Local test build
docker build -t test-motionweave frontend/
docker run --rm test-motionweave ls -la /app/deployment/

# Should show all 6 files
```

## Deployment Script Quirks

The `/usr/local/sbin/motionweave-deploy-web` script:
1. Receives gzipped Docker image tar via stdin
2. Extracts helper scripts from the image using `docker create` + `docker cp`
3. If extraction fails silently (2>/dev/null), script continues but fails later
4. Uses blue/green deployment pattern
5. Waits for health checks before switching nginx

**Important**: The script has hardcoded references that were updated from ClipWeave names. Verify these are correct:
- Upstream name should be: `upstream motionweave_web`
- Service names should contain `motionweave`

## Testing Deployment Locally

### 1. Build image
```bash
cd /path/to/motion-graphics-studio
docker buildx build --load --secret id=public_build_env,src=/tmp/public.env \
  --tag "motionweave-web:test" frontend/
```

### 2. Verify deployment files in image
```bash
docker run --rm motionweave-web:test ls -la /app/deployment/
```

Should output all 6 files.

### 3. Test deployment script with dummy image
```bash
docker save motionweave-web:test | gzip | \
  ssh -i ~/.ssh/weavemotion-web-deploy motionweave-web-deploy@216.158.233.6
```

## SSH Key Setup

If SSH auth fails with "Permission denied (publickey,password)":

### On local machine (Windows):
```powershell
# Check key exists
cat ~/.ssh/weavemotion-web-deploy.pub
```

### On VPS:
```bash
# Add public key to authorized_keys
echo 'command="exec /usr/local/sbin/motionweave-deploy-web",restrict ssh-rsa AAAAB3Nza...' >> \
  /opt/motionweave-web/.ssh/authorized_keys

# Verify permissions
ls -la /opt/motionweave-web/.ssh/authorized_keys
# Should be: -rw------- motionweave-web-deploy motionweave-web-deploy
```

## Health Checks

After deployment, verify:
```bash
# Local check (from VPS)
curl -s http://127.0.0.1:3003/api/healthz

# Public check
curl -s https://weavemotion.xyz/api/healthz

# Check container status
docker ps | grep motionweave
```

## Useful Commands

### On VPS
```bash
# Check deployment lock
cat /opt/motionweave-web/deploy.lock 2>/dev/null

# View deployment events
cat /opt/motionweave-web/deploy-events.jsonl | tail -20

# Check active slot
cat /opt/motionweave-web/active-slot

# Check nginx config
cat /etc/nginx/conf.d/motionweave-web-upstream.conf

# View container logs
docker logs motionweave-web-blue
docker logs motionweave-web-green

# Test deployment script directly
docker run --rm motionweave-web:latest ls /app/deployment/
```

## Related Artifacts

- **Payment Routing**: See `HOOKDECK_CONFIG.md` for payment webhook configuration
- **GitHub Workflows**: `.github/workflows/website-vps-deploy.yml` and `publish-packages.yml`
- **Dockerfile**: `frontend/Dockerfile`
- **Main README**: `README.md`

---

**Last Updated**: 2026-12-25
**Author**: Claude AI Agent
