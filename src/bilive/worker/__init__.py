from bilive.worker.locks import LockUnavailable, ProcessLock

__all__ = ["LockUnavailable", "ProcessLock", "Worker"]


def __getattr__(name: str):
    # Lock users must not initialize the runner and its nightly analysis pipeline.
    if name == "Worker":
        from bilive.worker.runner import Worker
        return Worker
    raise AttributeError(name)
