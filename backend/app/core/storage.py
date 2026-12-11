import os
import shutil
from abc import ABC, abstractmethod
from typing import BinaryIO
from app.config import settings

class StorageService(ABC):
    @abstractmethod
    def save_file(self, file_obj: BinaryIO, destination_path: str) -> str:
        pass

    @abstractmethod
    def get_file_path(self, file_path: str) -> str:
        pass

class LocalStorageService(StorageService):
    def __init__(self, base_path: str = settings.LOCAL_STORAGE_PATH):
        self.base_path = base_path
        os.makedirs(self.base_path, exist_ok=True)

    def save_file(self, file_obj: BinaryIO, relative_path: str) -> str:
        full_path = os.path.join(self.base_path, relative_path)
        os.makedirs(os.path.dirname(full_path), exist_ok=True)
        with open(full_path, "wb") as f:
            shutil.copyfileobj(file_obj, f)
        return full_path

    def get_file_path(self, relative_path: str) -> str:
        return os.path.join(self.base_path, relative_path)

def get_storage_service() -> StorageService:
    if settings.STORAGE_BACKEND == "s3":
        # S3 adapter can be configured here
        return LocalStorageService()
    return LocalStorageService()
