from dataclasses import dataclass


@dataclass
class TaskPayload:
    task_id: str
    weight: int


class Worker:
    def __init__(self, name: str) -> None:
        self.name = name

    def execute(self, payload: TaskPayload) -> int:
        base = payload.weight * 3
        return base + len(self.name)


def compute_metrics(values: list[int]) -> dict[str, int]:
    total = sum(values)
    count = len(values)
    return {"total": total, "count": count}


def calculateTotal(values: list[int]) -> int:
    return sum(values)
