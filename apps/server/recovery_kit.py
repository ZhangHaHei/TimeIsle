"""Interactive offline backup recovery. Never change the active Windows vault."""
import argparse
import base64
from getpass import getpass, GetPassWarning
import os
from pathlib import Path
import secrets
import sys
import warnings

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

from offsite_backup import restore

HEADER = b"TimeIsle-Recovery-1\n"
SALT_BYTES = 16


def cipher(password: bytes, salt: bytes) -> Fernet:
    # Version 1 uses fixed costs. Never take memory parameters from a file.
    kdf = Scrypt(salt=salt, length=32, n=2**17, r=8, p=1)
    return Fernet(base64.urlsafe_b64encode(kdf.derive(password)))


def read_kit(source: Path, password: bytes) -> bytes:
    if source.is_symlink() or not source.is_file():
        raise ValueError("Invalid recovery file")
    with source.open("rb") as stream:
        blob = stream.read(1025)
    if len(blob) > 1024 or not blob.startswith(HEADER):
        raise ValueError("Invalid recovery file")
    end = len(HEADER) + SALT_BYTES
    salt, token = blob[len(HEADER):end], blob[end:]
    if len(salt) != SALT_BYTES or not token:
        raise ValueError("Incomplete recovery file")
    # Require canonical encoding, including the padding, before decryption.
    if base64.urlsafe_b64encode(base64.urlsafe_b64decode(token)) != token:
        raise ValueError("Invalid encoding")
    content = cipher(password, salt).decrypt(token)
    if not content.startswith(HEADER) or len(content) != len(HEADER) + 32:
        raise ValueError("Unexpected payload")
    return content[len(HEADER):]


def create_kit(target: Path, archive: Path, key: bytes, password: bytes):
    if len(key) != 32 or target.suffix.lower() != ".tik":
        raise ValueError("Unexpected input")
    if target.exists() or target.is_symlink():
        raise FileExistsError()
    restore(archive, key)  # require a verified matching archive first
    salt = secrets.token_bytes(SALT_BYTES)
    token = cipher(password, salt).encrypt(HEADER + key)
    # Exclusive creation works on removable media without hard links.
    with target.open("xb") as out:
        out.write(HEADER + salt + token)
        out.flush()
        os.fsync(out.fileno())
    if not secrets.compare_digest(read_kit(target, password), key):
        raise ValueError("Readback failed")


def password_prompt(confirm=False):
    if not sys.stdin.isatty():
        raise RuntimeError("Interactive terminal required")
    with warnings.catch_warnings():
        warnings.simplefilter("error", GetPassWarning)
        value = getpass("请输入离线恢复口令（不回显）")
        if len(value.strip()) < 16:
            raise ValueError("Short password")
        if confirm and getpass("再次输入恢复口令（不回显）") != value:
            raise ValueError("Passwords differ")
        return value.encode("utf-8")


def windows_key():
    import win32crypt
    path = Path(os.environ["USERPROFILE"]) / "TimeIsleBackups" / "key.dpapi"
    if path.is_symlink() or not path.is_file():
        raise ValueError("Missing local key")
    return win32crypt.CryptUnprotectData(path.read_bytes(), None, None, None, 1)[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("export", "verify", "restore"))
    parser.add_argument("--kit", required=True, type=Path)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--dest", type=Path)
    args = parser.parse_args()
    if (args.action == "restore") != (args.dest is not None):
        parser.error("Only restore requires --dest")
    try:
        if args.action == "export":
            root = (Path(os.environ["USERPROFILE"]) / "TimeIsleBackups").resolve()
            if args.kit.resolve().is_relative_to(root) or args.kit.resolve().is_relative_to(args.archive.resolve().parent):
                print("请将恢复包放到备份目录以外的独立位置。")
                return 1
            print("请使用至少 16 个字符的独立长口令，并与恢复包分开保管。")
            password = password_prompt(confirm=True)
            create_kit(args.kit, args.archive, windows_key(), password)
            print("恢复包已写入并回读校验。请单独运行 verify，确认口令与备份匹配。")
        else:
            key = read_kit(args.kit, password_prompt())
            if args.dest:
                print("恢复目标将包含明文工作区，请妥善保管。")
            _, count = restore(args.archive, key, args.dest)
            print(("已恢复到新文件" if args.dest else "校验通过") + f"，共 {count} 个版本。")
        return 0
    except (KeyboardInterrupt, EOFError):
        print("操作已取消。")
    except FileExistsError:
        print("目标已存在或有数据库附属文件，请改用新文件名。")
    except InvalidToken:
        print("无法打开恢复包，请检查口令和文件是否完整。")
    except Exception:
        print("操作未完成。请检查交互终端、口令、文件、权限与空间。不要删除原件或使用未验证的输出。")
    return 1


if __name__ == "__main__":
    sys.exit(main())
