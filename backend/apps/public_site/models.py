from django.db import models


class PublicPage(models.Model):
    """An editorial override. Draft saves never change the public edition."""

    key = models.CharField(max_length=64)
    language = models.CharField(max_length=2, choices=(("ar", "Arabic"), ("en", "English")))
    draft = models.JSONField(default=dict)
    published = models.JSONField(default=dict)
    visible = models.BooleanField(default=True)
    revision = models.PositiveIntegerField(default=0)
    published_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("key", "language"), name="public_site_page_edition_unique"
            )
        ]

    def __str__(self) -> str:
        return f"{self.language}:{self.key}"
