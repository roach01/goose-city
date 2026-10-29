"""Interactive deployment-host account maintenance. Never pass passwords in argv."""
import argparse
import getpass

from sqlalchemy import delete, select

from .auth import MIN_PASSWORD_LENGTH, hash_password
from .db import session
from .models import RecoveryKey, Session, User


def main():
    parser = argparse.ArgumentParser(description="DataCenter account maintenance")
    parser.add_argument("action", choices=["reset-password"])
    parser.add_argument("--username", required=True)
    args = parser.parse_args()
    password = getpass.getpass(f"新密码（至少 {MIN_PASSWORD_LENGTH} 个字符）: ")
    if not MIN_PASSWORD_LENGTH <= len(password) <= 256:
        parser.exit(1, f"密码需要 {MIN_PASSWORD_LENGTH}–256 个字符\n")
    if password != getpass.getpass("再次输入新密码: "):
        parser.exit(1, "两次输入不同，未修改密码\n")
    with session() as db:
        user = db.scalar(select(User).where(User.username == args.username).with_for_update())
        if not user:
            parser.exit(1, "账号不存在\n")
        user.password_hash = hash_password(password)
        db.execute(delete(Session).where(Session.user_id == user.id))
        db.execute(delete(RecoveryKey).where(RecoveryKey.owner_id == user.id))
    print("密码已重置，所有登录会话和旧恢复密钥已失效。API Key 保持有效。")


if __name__ == "__main__":
    main()
