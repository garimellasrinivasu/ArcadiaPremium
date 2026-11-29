#!/bin/bash

# Configuration
BACKUP_DIR="$HOME/arcadia-backups"
CONTAINER_NAME="arcadia-db"
DB_USER="dev_user"
DB_NAME="arcadia"
RETENTION_DAYS=7

# Email Alert Configuration (Optional)
# Fill these in to receive an email if the backup fails
export ALERT_EMAIL="dinakar.anumolu@zohomail.com"
export SMTP_USER="dinakar.anumolu@zohomail.com"
export SMTP_HOST="smtp.zoho.com"
export SMTP_PORT="587"

# Load secure SMTP password from hidden server file
if [ -f "$HOME/.backup_secrets" ]; then
    source "$HOME/.backup_secrets"
fi

# Remote Sync Configuration
export REMOTE_SYNC_ENABLED="true"
export REMOTE_SERVER="192.168.1.9"
export REMOTE_USER="dinakar"  # Update with the correct username on 192.168.1.9
export REMOTE_DIR="~/arcadia-backups-sync"

send_email_alert() {
    local subject="$1"
    local message="$2"
    
    if [ -n "$ALERT_EMAIL" ] && [ -n "$SMTP_USER" ] && [ -n "$SMTP_PASS" ]; then
        echo "Sending email alert to $ALERT_EMAIL..."
        python3 -c "
import smtplib, os
from email.message import EmailMessage
msg = EmailMessage()
msg.set_content('''$message''')
msg['Subject'] = '$subject'
msg['From'] = os.environ.get('SMTP_USER')
msg['To'] = os.environ.get('ALERT_EMAIL')
try:
    server = smtplib.SMTP(os.environ.get('SMTP_HOST'), int(os.environ.get('SMTP_PORT')))
    server.starttls()
    server.login(os.environ.get('SMTP_USER'), os.environ.get('SMTP_PASS'))
    server.send_message(msg)
    server.quit()
    print('Alert email sent successfully.')
except Exception as e:
    print('Failed to send email alert:', str(e))
"
    else
        echo "Email alerts are not configured. Skipping email notification."
    fi
}

# Create backup directory if it doesn't exist
mkdir -p "$BACKUP_DIR"

# Generate timestamp
TIMESTAMP=$(date +"%Y-%m-%d_%H-%M-%S")
BACKUP_FILE="$BACKUP_DIR/${DB_NAME}_backup_${TIMESTAMP}.sql.gz"

echo "Starting database backup for $DB_NAME..."

# Execute pg_dump inside the container and compress the output
docker exec -t $CONTAINER_NAME pg_dump -U $DB_USER $DB_NAME | gzip > "$BACKUP_FILE"

if [ $? -eq 0 ]; then
    echo "Backup completed successfully: $BACKUP_FILE"
    
    # Sync to remote server if enabled
    if [ "$REMOTE_SYNC_ENABLED" = "true" ] && [ -n "$REMOTE_SERVER" ] && [ -n "$REMOTE_USER" ]; then
        echo "Syncing backup to remote server $REMOTE_SERVER..."
        
        # Ensure remote directory exists
        ssh -o StrictHostKeyChecking=no "$REMOTE_USER@$REMOTE_SERVER" "mkdir -p $REMOTE_DIR" 2>/dev/null
        
        # Copy the backup file
        scp -o StrictHostKeyChecking=no "$BACKUP_FILE" "$REMOTE_USER@$REMOTE_SERVER:$REMOTE_DIR/"
        
        if [ $? -eq 0 ]; then
            echo "Successfully synced backup to $REMOTE_SERVER."
        else
            echo "Warning: Failed to sync backup to $REMOTE_SERVER. Check your SSH keys and permissions."
            send_email_alert "CRITICAL: Backup Sync Failed" "CRITICAL: The ArcadiaPremium database backup was created successfully, but it FAILED to sync to the secondary server ($REMOTE_SERVER).\n\nPlease check the server SSH keys and network connections."
        fi
    fi
    
    # Checklist page uploads live on disk (Docker volume), not in the database: keep one mirror copy
    # (overwritten each night, so it doesn't multiply disk usage)
    if docker exec backend test -d /app/data/checklist-files 2>/dev/null; then
        echo "Copying checklist files..."
        rm -rf "$BACKUP_DIR/checklist-files.new"
        if docker cp backend:/app/data/checklist-files "$BACKUP_DIR/checklist-files.new"; then
            rm -rf "$BACKUP_DIR/checklist-files" && mv "$BACKUP_DIR/checklist-files.new" "$BACKUP_DIR/checklist-files"
            echo "Checklist files copied: $(du -sh "$BACKUP_DIR/checklist-files" | cut -f1)"
            if [ "$REMOTE_SYNC_ENABLED" = "true" ] && [ -n "$REMOTE_SERVER" ] && [ -n "$REMOTE_USER" ]; then
                scp -r -o StrictHostKeyChecking=no "$BACKUP_DIR/checklist-files" "$REMOTE_USER@$REMOTE_SERVER:$REMOTE_DIR/" \
                    || echo "Warning: Failed to sync checklist files to $REMOTE_SERVER."
            fi
        else
            rm -rf "$BACKUP_DIR/checklist-files.new"
            send_email_alert "WARNING: Checklist files backup failed" "The nightly copy of checklist page uploads (Sales Preparation / RERA) failed. The database backup itself completed."
        fi
    fi

    # Trip memories photos also live on disk: same single mirror copy
    if docker exec backend test -d /app/data/trip-photos 2>/dev/null; then
        echo "Copying trip photos..."
        rm -rf "$BACKUP_DIR/trip-photos.new"
        if docker cp backend:/app/data/trip-photos "$BACKUP_DIR/trip-photos.new"; then
            rm -rf "$BACKUP_DIR/trip-photos" && mv "$BACKUP_DIR/trip-photos.new" "$BACKUP_DIR/trip-photos"
            echo "Trip photos copied: $(du -sh "$BACKUP_DIR/trip-photos" | cut -f1)"
            if [ "$REMOTE_SYNC_ENABLED" = "true" ] && [ -n "$REMOTE_SERVER" ] && [ -n "$REMOTE_USER" ]; then
                scp -r -o StrictHostKeyChecking=no "$BACKUP_DIR/trip-photos" "$REMOTE_USER@$REMOTE_SERVER:$REMOTE_DIR/" \
                    || echo "Warning: Failed to sync trip photos to $REMOTE_SERVER."
            fi
        else
            rm -rf "$BACKUP_DIR/trip-photos.new"
            send_email_alert "WARNING: Trip photos backup failed" "The nightly copy of the trip memories photos failed. The database backup itself completed."
        fi
    fi

    # Bills attached to finance payment requests: same single mirror copy
    if docker exec backend test -d /app/data/finance-files 2>/dev/null; then
        echo "Copying finance request files..."
        rm -rf "$BACKUP_DIR/finance-files.new"
        if docker cp backend:/app/data/finance-files "$BACKUP_DIR/finance-files.new"; then
            rm -rf "$BACKUP_DIR/finance-files" && mv "$BACKUP_DIR/finance-files.new" "$BACKUP_DIR/finance-files"
            echo "Finance request files copied: $(du -sh "$BACKUP_DIR/finance-files" | cut -f1)"
            if [ "$REMOTE_SYNC_ENABLED" = "true" ] && [ -n "$REMOTE_SERVER" ] && [ -n "$REMOTE_USER" ]; then
                scp -r -o StrictHostKeyChecking=no "$BACKUP_DIR/finance-files" "$REMOTE_USER@$REMOTE_SERVER:$REMOTE_DIR/" \
                    || echo "Warning: Failed to sync finance request files to $REMOTE_SERVER."
            fi
        else
            rm -rf "$BACKUP_DIR/finance-files.new"
            send_email_alert "WARNING: Finance files backup failed" "The nightly copy of the bills attached to finance payment requests failed. The database backup itself completed."
        fi
    fi

    # Clean up old backups
    echo "Cleaning up backups older than $RETENTION_DAYS days..."
    find "$BACKUP_DIR" -name "${DB_NAME}_backup_*.sql.gz" -type f -mtime +$RETENTION_DAYS -delete
    echo "Cleanup complete."
else
    echo "Error: Database backup failed!"
    # Delete the potentially corrupted/empty backup file
    rm -f "$BACKUP_FILE"
    
    # Send email alert
    send_email_alert "CRITICAL: Database Backup Failed" "CRITICAL: The ArcadiaPremium database backup script encountered an error and failed to create a backup on the primary server.\n\nPlease check the server logs immediately."
    
    exit 1
fi
