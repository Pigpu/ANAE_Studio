from argparse import ArgumentParser
from collections import Counter
import json
from pathlib import Path


def reveal(votes: dict, key: dict) -> dict:
    if not isinstance(votes, dict) or votes.get("study") != "m1-05" or not isinstance(votes.get("choices"), list):
        raise ValueError("Expected an M1-05 listening ballot.")
    known_groups = {item["group"] for item in key.values()}
    seen, decoded, counts = set(), [], Counter()
    for vote in votes["choices"]:
        if not isinstance(vote, dict) or set(vote) != {"group", "choice", "notes"}:
            raise ValueError("Unexpected ballot fields.")
        group, choice, notes = vote["group"], vote["choice"], vote["notes"]
        if type(group) is not int or group not in known_groups or group in seen:
            raise ValueError("Unknown or repeated listening group.")
        if (choice is not None and not isinstance(choice, str)) or not isinstance(notes, str) or len(notes) > 500:
            raise ValueError("Invalid listening choice or notes.")
        seen.add(group)
        row = {**vote}
        if choice is None:
            counts["notes_only"] += 1
        elif choice == "tie":
            counts["tie"] += 1
        elif choice in key and key[choice]["group"] == group:
            row.update(key[choice])
            counts[row["method"]] += 1
        else:
            raise ValueError("Anonymous clip does not match its group.")
        decoded.append(row)
    return {"study": "m1-05", "groups_recorded": len(decoded), "counts": dict(counts), "choices": decoded}


def main() -> None:
    parser = ArgumentParser(description="Reveal methods from an exported blind-listening ballot.")
    parser.add_argument("votes", type=Path)
    parser.add_argument("--key", type=Path,
                        default=Path(__file__).with_name("m1-05-result") / "analysis" / "listening-key.json")
    args = parser.parse_args()
    votes = json.loads(args.votes.read_text(encoding="utf-8"))
    key = json.loads(args.key.read_text(encoding="utf-8"))
    print(json.dumps(reveal(votes, key), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
